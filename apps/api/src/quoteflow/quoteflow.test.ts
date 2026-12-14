import { describe, expect, it, vi } from "vitest";
import { createHmac } from "node:crypto";
import PDFDocument from "pdfkit";
import { quoteClientIp } from "./quoteflow-network.js";
import { safeRequestPath } from "../common/request-id.middleware.js";
import type { ExecutionContext } from "@nestjs/common";
import { QuoteFlowAccessGuard } from "./quoteflow-access.guard.js";
import { QuoteFlowRepository } from "./quoteflow.repository.js";
import { SupabaseService } from "../supabase/supabase.service.js";
import { buildQuotePdf } from "./quoteflow.pdf.js";
import { customerSchema, fileSchema, hideCosts, quoteInputSchema, responseSchema, ruleSchema, type PublicQuote } from "./quoteflow.types.js";

const id = "d135e2d9-84f1-4b99-ab27-e01b37d9c288";
const input = { customer_id: id, title: "浴室翻修", valid_until: "2026-09-30", tax_rule_id: id, payment_terms: "確認後付款", items: [{ catalog_id: id, quantity: 6 }] };
describe("trusted client address and rate limiting", () => {
  it("redacts public bearer links from application request logs", () => {
    expect(safeRequestPath("/quoteflow/public/secret-token/files/123")).toBe("/quoteflow/public/[redacted]/files/123");
    expect(safeRequestPath("/organizations/123/quoteflow/snapshot")).toBe("/organizations/123/quoteflow/snapshot");
  });
  const now = 1787810400000;
  const secret = "a".repeat(64);
  const headers = { "x-quoteflow-client-ip": "192.0.2.1", "x-quoteflow-timestamp": String(now), "x-quoteflow-signature": createHmac("sha256", secret).update(`${now}:192.0.2.1`).digest("hex") };
  const request = (values: Record<string, string>) => ({ ip: "127.0.0.1", header: (key: string) => values[key] }) as Parameters<typeof quoteClientIp>[0];
  it("accepts a recent server signature and rejects forged or stale signatures", () => {
    expect(quoteClientIp(request(headers), secret, false, now)).toBe("192.0.2.1");
    expect(quoteClientIp(request({ ...headers, "x-quoteflow-client-ip": "192.0.2.2" }), secret, false, now)).toBe("127.0.0.1");
    expect(quoteClientIp(request(headers), secret, false, now + 60001)).toBe("127.0.0.1");
    expect(quoteClientIp(request({ "x-vercel-forwarded-for": "192.0.2.1" }), undefined, false)).toBe("127.0.0.1");
  });
  it("returns 429 from a rejected database rate limit", async () => {
    const repository = Object.create(QuoteFlowRepository.prototype) as QuoteFlowRepository;
    repository.rpc = vi.fn().mockResolvedValue({ allowed: false, retryAfterSeconds: 30 });
    await expect(repository.rateLimit("sandbox", "192.0.2.1", 5, 3600)).rejects.toMatchObject({ status: 429 });
  });
});
describe("QuoteFlow validation and cost privacy", () => {
  it("validates a quote and rejects unbounded or invalid quantities", () => {
    expect(quoteInputSchema.parse(input).items[0]?.quantity).toBe(6);
    for (const quantity of [0, -1, NaN, Infinity, 1000001]) expect(quoteInputSchema.safeParse({ ...input, items: [{ catalog_id: id, quantity }] }).success).toBe(false);
  });
  it("rejects duplicate rules and invalid discounts", () => {
    expect(quoteInputSchema.safeParse({ ...input, items: [{ catalog_id: id, quantity: 1, rule_ids: [id, id] }] }).success).toBe(false);
    expect(quoteInputSchema.safeParse({ ...input, discount_percent: 101 }).success).toBe(false);
  });
  it("validates customer email, tax ID and attachments", () => {
    expect(customerSchema.safeParse({ name: "明盛", email: "invalid" }).success).toBe(false);
    expect(customerSchema.safeParse({ name: "明盛", tax_id: "123" }).success).toBe(false);
    expect(fileSchema.safeParse({ version_id: id, filename: "attack.svg", content_type: "image/svg+xml", base64: "PHN2Zz4=" }).success).toBe(false);
  });
  it("requires exact version, customer name and a modification message", () => {
    expect(responseSchema.safeParse({ kind: "accepted", customer_name: "王先生" }).success).toBe(false);
    expect(responseSchema.safeParse({ kind: "revision_requested", version_id: id, customer_name: "王先生", message: " " }).success).toBe(false);
  });
  it("validates tier rules and percent limits", () => {
    expect(ruleSchema.safeParse({ name: "級距", kind: "tiers", tiers: [{ min: 1, price: 100 }] }).success).toBe(false);
    expect(ruleSchema.safeParse({ name: "折扣", kind: "discount", value: 101 }).success).toBe(false);
  });
  it("removes all nested cost and margin fields without changing source", () => {
    const value = { total_cost: 10, snapshot: { total: 15, margin: 5, items: [{ name: "拆除", unit_cost: 10, cost: 10, subtotal: 15 }] }, versions: [{ margin_percent: 33 }] };
    const safe = hideCosts(value, false);
    expect(JSON.stringify(safe)).not.toMatch(/unit_cost|total_cost|margin|"cost"/);
    expect(safe.snapshot.total).toBe(15);
    expect(value.total_cost).toBe(10);
    expect(hideCosts(value, true)).toBe(value);
  });
  it("hashes bearer links with SHA256 and never stores plaintext tokens", () => {
    expect(QuoteFlowRepository.hash("secret-link")).toMatch(/^[a-f0-9]{64}$/);
    expect(QuoteFlowRepository.hash("other-link")).not.toBe(QuoteFlowRepository.hash("secret-link"));
  });
});
describe("server access guard", () => {
  const make = (headers: Record<string, string>, organizationId = id) => {
    const request = { params: { organizationId }, header: (name: string) => headers[name] };
    const context = { switchToHttp: () => ({ getRequest: () => request }) } as unknown as ExecutionContext;
    return { request, context };
  };
  it("blocks a sandbox token targeting a different tenant", async () => {
    const repository = { sandbox: vi.fn().mockResolvedValue({ organization_id: id }) } as unknown as QuoteFlowRepository;
    const guard = new QuoteFlowAccessGuard(repository, {} as SupabaseService);
    await expect(guard.canActivate(make({ "x-quoteflow-demo-token": "token" }, "87c90a53-1a9f-4c81-a4b3-36ab1c63a091").context)).rejects.toThrow("其他工作區");
  });
  it("does not trust role headers on authenticated sessions", async () => {
    const access = vi.fn().mockResolvedValue({ organizationId: id, accountId: id, role: "sales", canViewCost: false });
    const repository = { access, rateLimit: vi.fn() } as unknown as QuoteFlowRepository;
    const supabase = { getUser: vi.fn().mockResolvedValue({ id }), getMembershipRole: vi.fn().mockResolvedValue("sales"), hasPermission: vi.fn().mockResolvedValue(true) } as unknown as SupabaseService;
    const guard = new QuoteFlowAccessGuard(repository, supabase);
    await guard.canActivate(make({ authorization: "Bearer valid", "x-quoteflow-role": "admin" }).context);
    expect(access).toHaveBeenCalledWith(id, "sales", id);
  });
  it("fails closed when sandbox session has expired", async () => {
    const repository = { sandbox: vi.fn().mockResolvedValue(null) } as unknown as QuoteFlowRepository;
    await expect(new QuoteFlowAccessGuard(repository, {} as SupabaseService).canActivate(make({ "x-quoteflow-demo-token": "expired" }).context)).rejects.toThrow("已到期");
  });
});
describe("formal PDF", () => {
  it("embeds CJK font and paginates all long line items without truncation", async () => {
    const quote: PublicQuote = { id, quote_number: "Q-2026-0301", version_id: id, version: 2, created_at: "2026-08-27T00:00:00Z", status: "draft", snapshot: { title: "浴室翻修工程", items: Array.from({ length: 35 }, (_, i) => ({ catalog_id: id, name: `防水與貼磚 ${i}`, section: "泥作工程", description: "現場確認後施作，包含清潔與保護。".repeat(4), quantity: 6, unit: "坪", unit_price: 1800, original: 10800, discount: 0, subtotal: 10800, tax: 540 })), original_amount: 378000, discount_amount: 0, subtotal: 378000, tax: 18900, total: 396900, notes: "確認規格後開工。".repeat(100), payment_terms: "訂金 30%，驗收支付尾款。", valid_until: "2026-09-30", company: { name: "禾築工程", logo_text: "禾築", address: "屏東市仁愛路 128 號", phone: "08-732-1680", tax_id: "90728416" }, customer: { name: "明盛室內設計", contact_name: "王先生", address: "屏東市民生路 25 號", phone: "", email: "", tax_id: "" } } };
    const originalFont = PDFDocument.prototype.font;
    let initialFont: unknown;
    const fontCalls = vi.spyOn(PDFDocument.prototype, "font").mockImplementationOnce(function (this: PDFKit.PDFDocument, ...args) {
      initialFont = args[0];
      fontCalls.mockRestore();
      return originalFont.apply(this, args);
    });
    const pdf = await buildQuotePdf(quote);
    fontCalls.mockRestore();
    expect(initialFont).toMatch(/NotoSansTC-Regular\.otf$/);
    expect(pdf.subarray(0, 5).toString()).toBe("%PDF-");
    const objects = pdf.toString("latin1");
    expect(objects.match(/\/Type \/Page\b/g)!.length).toBeGreaterThan(3);
    expect(objects).toMatch(/\/FontFile[23]/);
    expect(objects).toContain("%%EOF");
  });
});
