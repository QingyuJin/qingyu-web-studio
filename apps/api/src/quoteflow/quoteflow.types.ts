import { z } from "zod";

export const quoteRoleSchema = z.enum(["sales", "manager", "admin"]);
export type QuoteRole = z.infer<typeof quoteRoleSchema>;
export interface QuoteAccess {
  organizationId: string;
  accountId: string;
  actorUserId: string | null;
  role: QuoteRole;
  canViewCost: boolean;
  kind: "demo" | "authenticated";
  name: string;
}
const id = z.string().uuid();
const text = (max = 160) => z.string().trim().max(max);
const amount = z.number().finite().min(0).max(100_000_000);
export const customerSchema = z.object({
  id: id.optional(), name: text().min(1), contact_name: text(120).default(""),
  phone: text(40).default(""), email: z.union([z.literal(""), z.email()]).default(""),
  tax_id: z.union([z.literal(""), z.string().regex(/^\d{8}$/)]).default(""),
  address: text(500).default(""), notes: text(2000).default(""), tags: z.array(text(30)).max(12).default([]),
});
export const quoteInputSchema = z.object({
  customer_id: id, title: text().min(1), base_version_id: id.optional(),
  valid_until: z.iso.date(), tax_rule_id: id,
  discount_percent: z.number().finite().min(0).max(100).default(0),
  notes: text(4000).default(""), payment_terms: text(2000),
  items: z.array(z.object({
    catalog_id: id, quantity: z.number().finite().min(0.001).max(1_000_000),
    unit_price: amount.optional(), section: text(120).default(""),
    description: text(1000).optional(), discount_percent: z.number().finite().min(0).max(100).default(0),
    rule_ids: z.array(id).max(10).default([]).refine((ids) => new Set(ids).size === ids.length, "請勿重複選擇加價規則"),
  })).min(1).max(100),
});
export const catalogSchema = z.object({
  id: id.optional(), sku: text(60).min(1), name: text().min(1), description: text(1000).default(""),
  category: text(80).min(1), kind: z.enum(["product", "service"]), unit: text(30).min(1),
  unit_cost: amount, unit_price: amount, active: z.boolean().default(true),
});
export const ruleSchema = z.object({
  id: id.optional(), catalog_id: id.nullable().default(null), name: text().min(1),
  kind: z.enum(["tiers", "percentage", "addon", "discount", "minimum", "tax"]),
  value: amount.default(0), tiers: z.array(z.object({ min: z.number().finite().min(0), price: amount })).max(20).default([]),
  active: z.boolean().default(true),
}).superRefine((rule, ctx) => {
  if (["tax", "discount", "percentage", "addon"].includes(rule.kind) && rule.value > 100) ctx.addIssue({ code: "custom", message: "百分比不可超過 100", path: ["value"] });
  if (["tiers", "minimum", "percentage"].includes(rule.kind) && !rule.catalog_id) ctx.addIssue({ code: "custom", message: "請選擇套用的品項", path: ["catalog_id"] });
  if (rule.kind === "tiers" && (!rule.tiers.length || new Set(rule.tiers.map((t) => t.min)).size !== rule.tiers.length)) ctx.addIssue({ code: "custom", message: "請設定不重複的數量級距", path: ["tiers"] });
});
export const settingsSchema = z.object({
  company_name: text().min(1), tax_id: text(8), phone: text(40), address: text(500), logo_text: text(8).min(1),
  default_valid_days: z.number().int().min(1).max(365), minimum_margin: z.number().min(0).max(100),
  sales_discount_limit: z.number().min(0).max(100), payment_terms: text(2000),
});
export const versionActionSchema = z.object({ version_id: id });
export const deliverySchema = versionActionSchema.extend({ channel: z.enum(["email", "line"]), recipient: text(320).min(1) });
export const lostSchema = versionActionSchema.extend({ reason: z.enum(["price", "postponed", "competitor", "cancelled", "unreachable", "other"]) });
export const responseSchema = versionActionSchema.extend({
  kind: z.enum(["accepted", "revision_requested"]), customer_name: text(120).min(1), message: text(2000).default(""),
}).refine((value) => value.kind !== "revision_requested" || value.message.length > 0, "請告訴我們需要修改的內容");
export const fileSchema = z.object({
  version_id: id, filename: text(180).min(1),
  content_type: z.enum(["application/pdf", "image/png", "image/jpeg", "image/webp"]),
  base64: z.string().min(4).max(2_800_000).regex(/^[A-Za-z0-9+/]+={0,2}$/), public_to_customer: z.boolean().default(false),
});
export const searchSchema = z.object({
  search: text(120).default(""), status: z.enum(["all", "waiting", "draft", "pending_approval", "sent", "viewed", "awaiting_reply", "accepted", "revision_requested", "lost", "expired"]).default("all"),
  page: z.coerce.number().int().min(1).max(10000).default(1),
});
export type RecordData = Record<string, unknown>;
export interface QuoteLine {
  catalog_id: string; name: string; description: string; section: string; quantity: number; unit: string;
  unit_price: number; unit_cost?: number; cost?: number; original: number; discount: number; subtotal: number; tax: number;
}
export interface QuoteSnapshot {
  title: string; items: QuoteLine[]; original_amount: number; discount_amount: number;
  subtotal: number; tax: number; total: number; total_cost?: number; margin?: number; margin_percent?: number;
  needs_approval?: boolean; low_margin?: boolean; notes: string; payment_terms: string; valid_until: string;
  company: { name: string; logo_text: string; address: string; phone: string; tax_id: string };
  customer: { name: string; contact_name: string; address: string; phone: string; email: string; tax_id: string };
}
export interface PublicQuote {
  id: string; quote_number: string; version_id: string; version: number; created_at: string; status: string; snapshot: QuoteSnapshot;
}

/** Defense in depth for all internal response paths, including version inputs. */
export function hideCosts<T>(value: T, allowed: boolean): T {
  if (allowed || value === null || typeof value !== "object") return value;
  if (Array.isArray(value)) return value.map((item: unknown) => hideCosts(item, false)) as T;
  return Object.fromEntries(Object.entries(value).filter(([key]) => ![
    "unit_cost", "cost", "total_cost", "margin", "margin_percent", "average_margin", "low_margin",
  ].includes(key)).map(([key, item]) => [key, hideCosts(item, false)])) as T;
}
