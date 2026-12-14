import { createHmac, randomBytes, randomUUID } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, Inject, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import type { ApiEnvironment } from "@qingyu/config/api";
import { z } from "zod";
import { API_ENVIRONMENT } from "../environment.js";
import { QuoteFlowRepository, quoteDatabaseError } from "./quoteflow.repository.js";
import { buildQuotePdf } from "./quoteflow.pdf.js";
import type { Request } from "express";
import { quoteClientIp } from "./quoteflow-network.js";
import { hideCosts, type PublicQuote, type QuoteAccess, type RecordData, type searchSchema, type deliverySchema, type fileSchema, type responseSchema } from "./quoteflow.types.js";

@Injectable()
export class QuoteFlowService {
  constructor(readonly repository: QuoteFlowRepository, @Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment) {}
  clientIp(request: Request) { return quoteClientIp(request, this.environment.QUOTEFLOW_PROXY_SECRET); }
  async demoSession(token?: string) {
    const session = token ? await this.repository.sandbox(token) : null;
    if (!session) throw new UnauthorizedException("請開啟新的體驗工作區。");
    return { ...session, organization_name: "禾築工程" };
  }
  async authenticatedSession(userId: string, organizationId?: string) {
    let query = this.repository.database.from("organization_memberships").select("organization_id,organization:organizations!organization_memberships_organization_id_fkey(name),role:roles!organization_memberships_role_id_fkey(slug)").eq("user_id", userId).order("created_at").limit(1);
    if (organizationId) query = query.eq("organization_id", organizationId);
    const { data, error } = await query.maybeSingle();
    if (error) throw quoteDatabaseError(error);
    if (!data) throw new ForbiddenException("請先加入公司工作區。");
    const row = data as unknown as { organization_id: string; organization: { name: string }; role: { slug: string } };
    await this.repository.rpc("quoteflow_initialize", { org: row.organization_id, actor_user: userId });
    return { organization_id: row.organization_id, organization_name: row.organization.name, role: row.role.slug === "staff" ? "sales" : row.role.slug };
  }
  private async rows(query: PromiseLike<{ data: unknown; error: { code?: string; message?: string } | null }>) {
    const { data, error } = await query;
    if (error) throw quoteDatabaseError(error);
    return (data ?? []) as RecordData[];
  }
  async snapshot(access: QuoteAccess, filters: z.infer<typeof searchSchema>) {
    await this.repository.rpc("quoteflow_expire", { org: access.organizationId });
    const db = this.repository.database;
    // Search is evaluated by Postgres over the entire tenant, before pagination.
    const term = filters.search.replace(/[,%()\\_*]/g, " ").trim();
    let customerQuery = db.from("quoteflow_customers").select("*").eq("organization_id", access.organizationId);
    if (access.role === "sales") customerQuery = customerQuery.eq("owner_id", access.accountId);
    if (term) customerQuery = customerQuery.or(`name.ilike.%${term}%,contact_name.ilike.%${term}%,phone.ilike.%${term}%`);
    const customers = await this.rows(customerQuery.order("name").limit(500));
    const quoteResult = await this.repository.rpc<{ quotes: RecordData[]; total: number }>("quoteflow_search", { org: access.organizationId, actor: access.accountId, term: filters.search, state: filters.status, page_number: filters.page });
    let tasksQuery = db.from("quoteflow_quotes").select("id,title,status,quote_number,customer:quoteflow_customers!quoteflow_quotes_customer_id_organization_id_fkey(name),current:quoteflow_versions!quoteflow_quotes_current_version_id_id_organization_id_fkey(total,version)").eq("organization_id", access.organizationId).in("status", ["revision_requested", "pending_approval", "awaiting_reply", "viewed", "sent"]);
    if (access.role === "sales") tasksQuery = tasksQuery.eq("owner_id", access.accountId);
    const [catalog, rules, settings, accounts, tasks, analytics] = await Promise.all([
      this.rows(db.from("quoteflow_catalog").select("*").eq("organization_id", access.organizationId).order("sku").limit(1000)),
      this.rows(db.from("quoteflow_pricing_rules").select("*").eq("organization_id", access.organizationId).order("name").limit(1000)),
      this.rows(db.from("quoteflow_settings").select("*").eq("organization_id", access.organizationId)),
      this.rows(db.from("quoteflow_accounts").select("id,name,role,can_view_cost").eq("organization_id", access.organizationId)),
      this.rows(tasksQuery.order("updated_at", { ascending: false }).limit(1000)),
      this.analytics(access, new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString(), new Date(Date.now() + 86400000).toISOString()),
    ]);
    return hideCosts({ access, customers, quotes: quoteResult.quotes, total: quoteResult.total, catalog, rules, settings: settings[0], accounts, tasks, analytics,
      providers: { email: Boolean(this.environment.RESEND_API_KEY && this.environment.EMAIL_FROM) && access.kind !== "demo", line: Boolean(this.environment.LINE_CHANNEL_ACCESS_TOKEN) && access.kind !== "demo" } }, access.canViewCost);
  }
  async searchCustomers(access: QuoteAccess, search: string) {
    const term = search.replace(/[,%()\\_*]/g, " ").trim();
    let query = this.repository.database.from("quoteflow_customers").select("*").eq("organization_id", access.organizationId);
    if (access.role === "sales") query = query.eq("owner_id", access.accountId);
    if (term) query = query.or(`name.ilike.%${term}%,contact_name.ilike.%${term}%,phone.ilike.%${term}%`);
    return this.rows(query.order("name").limit(50));
  }
  async detail(access: QuoteAccess, quoteId: string) {
    const quote = await this.repository.quote(access, quoteId);
    const db = this.repository.database;
    const [versions, responses, approvals, shares, audit, files, projects, deliveries] = await Promise.all([
      this.rows(db.from("quoteflow_versions").select("*").eq("organization_id", access.organizationId).eq("quote_id", quoteId).order("version", { ascending: false })),
      this.rows(db.from("quoteflow_responses").select("id,version_id,kind,customer_name,message,created_at").eq("organization_id", access.organizationId).eq("quote_id", quoteId).order("created_at")),
      this.rows(db.from("quoteflow_approvals").select("*").eq("organization_id", access.organizationId).eq("version_id", String(quote.current_version_id))),
      this.rows(db.from("quoteflow_shares").select("id,version_id,first_viewed_at,last_viewed_at,view_count,published_at,revoked_at").eq("organization_id", access.organizationId).eq("quote_id", quoteId)),
      this.rows(db.from("audit_logs").select("id,action,metadata,created_at").eq("organization_id", access.organizationId).eq("target_id", quoteId).like("action", "quoteflow.%").order("created_at", { ascending: false }).limit(300)),
      this.rows(db.from("quoteflow_attachments").select("id,version_id,public_to_customer,kind,file:stored_files(original_filename,size_bytes,content_type)").eq("organization_id", access.organizationId).eq("quote_id", quoteId)),
      this.rows(db.from("quoteflow_projects").select("*").eq("organization_id", access.organizationId).eq("quote_id", quoteId)),
      this.rows(db.from("notification_deliveries").select("id,channel,status,error_code,created_at,provider_message_id").eq("organization_id", access.organizationId).eq("template", "quoteflow.quote").contains("metadata", { quote_id: quoteId }).order("created_at", { ascending: false })),
    ]);
    return hideCosts({ quote, versions, responses, approvals, shares, audit, files, projects, deliveries }, access.canViewCost);
  }
  async customer(access: QuoteAccess, customerId: string) {
    let customerQuery = this.repository.database.from("quoteflow_customers").select("*").eq("organization_id", access.organizationId).eq("id", customerId);
    if (access.role === "sales") customerQuery = customerQuery.eq("owner_id", access.accountId);
    const customer = await this.rows(customerQuery);
    if (!customer.length) throw new NotFoundException("找不到這位客戶。");
    let history = this.repository.database.from("quoteflow_quotes").select("id,quote_number,title,status,created_at,current:quoteflow_versions!quoteflow_quotes_current_version_id_id_organization_id_fkey(total,version)").eq("organization_id", access.organizationId).eq("customer_id", customerId);
    if (access.role === "sales") history = history.eq("owner_id", access.accountId);
    const quotes = await this.rows(history.order("created_at", { ascending: false }));
    return { customer: customer[0], quotes, accepted_amount: quotes.filter((q) => q.status === "accepted").reduce((sum, q) => sum + Number((q.current as RecordData).total), 0) };
  }
  async preview(access: QuoteAccess, payload: RecordData) {
    return hideCosts(await this.repository.rpc("quoteflow_calculate", { org: access.organizationId, actor: access.accountId, payload }), access.canViewCost);
  }
  async analytics(access: QuoteAccess, start: string, end: string) {
    return hideCosts(await this.repository.rpc("quoteflow_analytics", { org: access.organizationId, actor: access.accountId, start_date: start, end_date: end }), access.canViewCost);
  }
  async share(access: QuoteAccess, quoteId: string, versionId: string) {
    await this.pdf(access, quoteId, versionId);
    const token = randomBytes(32).toString("base64url");
    await this.repository.mutate(access, "share", quoteId, { version_id: versionId, token_hash: QuoteFlowRepository.hash(token) });
    return { url: `/q/${token}`, message: "安全連結已建立，可複製給客戶。" };
  }
  async deliver(access: QuoteAccess, quoteId: string, payload: z.infer<typeof deliverySchema>) {
    if (access.kind === "demo") throw new BadRequestException("體驗工作區不會寄送外部通知，請使用安全連結。");
    if (payload.channel === "email" && !z.email().safeParse(payload.recipient).success) throw new BadRequestException("Email 格式不正確。");
    if (payload.channel === "line" && !/^[UCR][0-9a-f]{32}$/.test(payload.recipient)) throw new BadRequestException("請填入已授權的 LINE 收件者 ID。");
    const token = randomBytes(32).toString("base64url");
    const delivery = await this.repository.mutate(access, "delivery_start", quoteId, { ...payload, token_hash: QuoteFlowRepository.hash(token) });
    let providerId: string;
    try {
      await this.pdf(access, quoteId, payload.version_id);
      const url = `https://www.qingyuweb.com/q/${token}`;
      let response: Response;
      if (payload.channel === "email" && this.environment.RESEND_API_KEY && this.environment.EMAIL_FROM) {
        response = await fetch("https://api.resend.com/emails", { method: "POST", headers: { authorization: `Bearer ${this.environment.RESEND_API_KEY}`, "content-type": "application/json", "Idempotency-Key": String(delivery.delivery_id) }, body: JSON.stringify({ from: this.environment.EMAIL_FROM, to: [payload.recipient], subject: "您的報價已準備好", text: `請查看報價內容，確認後可直接回覆：\n${url}` }), signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw new Error("DELIVERY_FAILED");
        const data = await response.json() as { id?: string }; if (!data.id) throw new Error("DELIVERY_UNCONFIRMED"); providerId = data.id;
      } else if (payload.channel === "line" && this.environment.LINE_CHANNEL_ACCESS_TOKEN) {
        response = await fetch("https://api.line.me/v2/bot/message/push", { method: "POST", headers: { authorization: `Bearer ${this.environment.LINE_CHANNEL_ACCESS_TOKEN}`, "content-type": "application/json", "X-Line-Retry-Key": String(delivery.delivery_id) }, body: JSON.stringify({ to: payload.recipient, messages: [{ type: "text", text: `您的報價已準備好：\n${url}` }] }), signal: AbortSignal.timeout(15000) });
        if (!response.ok || !response.headers.get("x-line-request-id")) throw new Error("DELIVERY_FAILED"); providerId = response.headers.get("x-line-request-id")!;
      } else throw new Error("PROVIDER_NOT_CONFIGURED");
    } catch (error) {
      await this.repository.mutate(access, "delivery_finish", quoteId, { delivery_id: delivery.delivery_id, status: "failed", error_code: error instanceof Error && error.message === "PROVIDER_NOT_CONFIGURED" ? "PROVIDER_NOT_CONFIGURED" : "DELIVERY_FAILED" });
      throw new ServiceUnavailableException("傳送失敗，報價與紀錄已保留。請檢查通知設定後重試。");
    }
    // A persistence failure after provider acceptance is surfaced; never log a
    // failure over a possibly successful provider send or fabricate a sent state.
    await this.repository.mutate(access, "delivery_finish", quoteId, { delivery_id: delivery.delivery_id, status: "sent", provider_message_id: providerId });
    return { sent: true };
  }
  async latest(token: string, versionId: string, ip: string) {
    await this.repository.rateLimit("latest", ip, 60);
    // A repeat click resolves to the same capability without persisting plaintext.
    const next = createHmac("sha256", token).update("review:" + versionId).digest("base64url");
    await this.repository.rpc("quoteflow_public_action", {
      token_digest: QuoteFlowRepository.hash(token), operation: "latest",
      payload: { version_id: versionId, token_hash: QuoteFlowRepository.hash(next) },
    });
    return { url: "/q/" + next };
  }
  async publicQuote(token: string, operation: "view" | "read", ip: string) {
    await this.repository.rateLimit("public-ip", ip, 180);
    await this.repository.rateLimit("public", `${ip}:${token}`, 90);
    const quote = await this.repository.rpc<PublicQuote>("quoteflow_public_action", { token_digest: QuoteFlowRepository.hash(token), operation });
    const files = await this.rows(this.repository.database.from("quoteflow_attachments").select("id,file:stored_files(original_filename,size_bytes,content_type)").eq("quote_id", quote.id).eq("version_id", quote.version_id).eq("public_to_customer", true).eq("kind", "attachment"));
    return { ...quote, files };
  }
  async respond(token: string, payload: z.infer<typeof responseSchema>, ip: string, userAgent: string, requestId: string) {
    await this.repository.rateLimit("response", `${ip}:${token}`, 12);
    return this.repository.rpc("quoteflow_public_action", { token_digest: QuoteFlowRepository.hash(token), operation: payload.kind, payload: { ...payload, request_metadata: { ip_hash: QuoteFlowRepository.hash(ip), user_agent: userAgent.slice(0, 300), request_id: requestId } } });
  }
  async pdf(access: QuoteAccess, quoteId: string, versionId: string) {
    const q = await this.repository.quote(access, quoteId);
    const { data: v, error } = await this.repository.database.from("quoteflow_versions").select("id,version,snapshot,created_at").eq("organization_id", access.organizationId).eq("quote_id", quoteId).eq("id", versionId).maybeSingle();
    if (error) throw quoteDatabaseError(error);
    if (!v) throw new NotFoundException("找不到這個版本。");
    const existing = await this.rows(this.repository.database.from("quoteflow_attachments").select("id").eq("organization_id", access.organizationId).eq("version_id", versionId).eq("kind", "pdf"));
    if (existing[0]) return this.download(access, quoteId, String(existing[0].id));
    const quote = { id: quoteId, quote_number: String(q.quote_number), status: String(q.status), version_id: versionId, version: Number(v.version), created_at: String(v.created_at), snapshot: hideCosts(v.snapshot, false) } as PublicQuote;
    const buffer = await buildQuotePdf(quote);
    const filename = `${quote.quote_number}-V${quote.version}.pdf`;
    try { await this.storeFile(access, quoteId, { version_id: versionId, filename, content_type: "application/pdf", public_to_customer: true }, buffer, "pdf"); }
    catch (error) {
      if (!(error instanceof ConflictException)) throw error;
    }
    return { buffer, contentType: "application/pdf", filename };
  }
  async upload(access: QuoteAccess, quoteId: string, input: z.infer<typeof fileSchema>) {
    const bytes = Buffer.from(input.base64, "base64");
    if (bytes.length > 2_097_152) throw new BadRequestException("附件請小於 2 MB。");
    const magic = input.content_type === "application/pdf" ? bytes.subarray(0, 5).toString() === "%PDF-" : input.content_type === "image/png" ? bytes.subarray(0, 8).toString("hex") === "89504e470d0a1a0a" : input.content_type === "image/jpeg" ? bytes[0] === 255 && bytes[1] === 216 && bytes[2] === 255 : bytes.subarray(0, 4).toString() === "RIFF" && bytes.subarray(8, 12).toString() === "WEBP";
    if (!magic) throw new BadRequestException("檔案內容與格式不符。");
    return this.storeFile(access, quoteId, input, bytes, "attachment");
  }
  private async storeFile(access: QuoteAccess, quoteId: string, input: { version_id: string; filename: string; content_type: string; public_to_customer: boolean }, buffer: Buffer, kind: string) {
    await this.repository.quote(access, quoteId);
    const path = `${access.organizationId}/${quoteId}/${input.version_id}/${randomUUID()}`;
    const { error } = await this.repository.database.storage.from("quoteflow").upload(path, buffer, { contentType: input.content_type, upsert: false });
    if (error) throw new ServiceUnavailableException("附件未能儲存，請稍後重試。");
    try { return await this.repository.mutate(access, "file", quoteId, { ...input, object_path: path, size: buffer.length, checksum: QuoteFlowRepository.hash(buffer), kind }); }
    catch (error) { await this.repository.database.storage.from("quoteflow").remove([path]); throw error; }
  }
  async download(access: QuoteAccess, quoteId: string, fileId: string) {
    await this.repository.quote(access, quoteId);
    return this.fileBytes(quoteId, fileId);
  }
  async publicDownload(token: string, fileId: string, ip: string) {
    const quote = await this.publicQuote(token, "read", ip);
    return this.fileBytes(quote.id, fileId, quote.version_id);
  }
  async publicPdf(token: string, ip: string) {
    const quote = await this.publicQuote(token, "read", ip);
    const files = await this.rows(this.repository.database.from("quoteflow_attachments").select("id").eq("quote_id", quote.id).eq("version_id", quote.version_id).eq("kind", "pdf").eq("public_to_customer", true));
    if (!files[0]) throw new NotFoundException("這份報價尚未產生 PDF，請聯絡業務。");
    return this.fileBytes(quote.id, String(files[0].id), quote.version_id);
  }
  private async fileBytes(quoteId: string, fileId: string, publicVersion?: string) {
    let query = this.repository.database.from("quoteflow_attachments").select("*,file:stored_files(*)").eq("quote_id", quoteId).eq("id", fileId);
    if (publicVersion) query = query.eq("version_id", publicVersion).eq("public_to_customer", true);
    const { data, error } = await query.maybeSingle();
    if (error) throw quoteDatabaseError(error);
    if (!data) throw new NotFoundException("找不到這份附件。");
    const file = data.file as RecordData;
    if (file.organization_id !== data.organization_id || file.bucket !== "quoteflow") throw new ForbiddenException();
    const downloaded = await this.repository.database.storage.from("quoteflow").download(String(file.object_path));
    if (downloaded.error || !downloaded.data) throw new ServiceUnavailableException("暫時無法讀取附件。");
    return { buffer: Buffer.from(await downloaded.data.arrayBuffer()), contentType: String(file.content_type), filename: String(file.original_filename) };
  }
}
