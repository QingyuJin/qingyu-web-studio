import { createHash, randomBytes } from "node:crypto";
import { BadRequestException, ConflictException, ForbiddenException, HttpException, Inject, Injectable, NotFoundException, ServiceUnavailableException } from "@nestjs/common";
import type { ApiEnvironment } from "@qingyu/config/api";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { API_ENVIRONMENT } from "../environment.js";
import type { QuoteAccess, QuoteRole, RecordData } from "./quoteflow.types.js";

export function quoteDatabaseError(error: { code?: string; message?: string } | null) {
  const messages: Record<string, string> = {
    QUOTEFLOW_APPROVAL_REQUIRED: "需要主管確認，核准後才能分享。", QUOTEFLOW_VERSION_CONFLICT: "報價已有新版本，請重新整理後再操作。",
    QUOTEFLOW_NOT_SENDABLE: "請先建立新版或延長有效期限，再分享給客戶。", QUOTEFLOW_RESPONSE_CLOSED: "這份報價已結案、到期或正在修改，請聯絡業務。",
    QUOTEFLOW_CLOSED: "這份報價已結案，舊版會永久保留。", QUOTEFLOW_LINK_UNAVAILABLE: "連結無效或尚未開放。", QUOTEFLOW_LINK_REPLACED: "這份報價已有新版本，請向業務索取新連結。",
    QUOTEFLOW_SANDBOX_EXPIRED: "這次體驗已到期，請開啟新的工作區。", QUOTEFLOW_PRICE_PERMISSION: "只有主管可以調整單價。",
    QUOTEFLOW_ACCEPTANCE_REQUIRED: "客戶接受後才能轉成案件。", QUOTEFLOW_INVALID_EXPIRY: "請設定今天起一年內的有效日期。",
    QUOTEFLOW_APPROVAL_NOT_REQUESTED: "請先提出主管確認。",
  };
  const message = messages[error?.message ?? ""] ?? "無法完成這個操作，請確認資料與操作權限。";
  if (error?.code === "42501") return new ForbiddenException(message);
  if (error?.code === "P0002") return new NotFoundException(message);
  if (["PT409", "40001", "23505"].includes(error?.code ?? "")) return new ConflictException(message);
  if (["22023", "23514", "22P02"].includes(error?.code ?? "")) return new BadRequestException(message);
  return new ServiceUnavailableException({ code: "QUOTEFLOW_DATABASE_UNAVAILABLE", message: "資料庫暫時無法完成操作，請稍後再試。" });
}

@Injectable()
export class QuoteFlowRepository {
  readonly database: SupabaseClient;
  constructor(@Inject(API_ENVIRONMENT) environment: ApiEnvironment) {
    this.database = createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, { auth: { persistSession: false, autoRefreshToken: false } });
  }
  static hash(value: string | Buffer) { return createHash("sha256").update(value).digest("hex"); }
  async rpc<T = RecordData>(name: string, args: RecordData): Promise<T> {
    const { data, error } = await this.database.rpc(name, args);
    if (error) throw quoteDatabaseError(error);
    return data as T;
  }
  async rateLimit(scope: string, subject: string, limit = 120, window = 60) {
    const result = await this.rpc<{ allowed: boolean; retryAfterSeconds: number }>("floworder_consume_rate_limit", {
      request_scope: `quoteflow.${scope}`, request_subject_hash: QuoteFlowRepository.hash(subject), max_requests: limit, window_seconds: window,
    });
    if (!result.allowed) throw new HttpException({ code: "QUOTEFLOW_RATE_LIMIT", message: "操作稍快了，請稍候再試。", retry_after: result.retryAfterSeconds }, 429);
  }
  async createSandbox(ip: string) {
    await this.rateLimit("sandbox", ip, 5, 3600);
    const token = randomBytes(32).toString("base64url");
    return { ...await this.rpc("quoteflow_create_sandbox", { token_digest: QuoteFlowRepository.hash(token) }), token };
  }
  async sandbox(token: string) {
    if (!/^[\w-]{43}$/.test(token)) return null;
    const { data, error } = await this.database.from("quoteflow_sandboxes").select("organization_id,expires_at").eq("token_hash", QuoteFlowRepository.hash(token)).gt("expires_at", new Date().toISOString()).maybeSingle();
    if (error) throw quoteDatabaseError(error);
    return data as { organization_id: string; expires_at: string } | null;
  }
  async access(organizationId: string, role: QuoteRole, userId: string | null): Promise<QuoteAccess> {
    let query = this.database.from("quoteflow_accounts").select("id,name,role,can_view_cost").eq("organization_id", organizationId).eq("active", true);
    if (userId) query = query.eq("user_id", userId);
    else {
      query = query.eq("role", role).order("name").limit(1);
      if (role === "sales") query = query.eq("name", "陳怡安 Amy");
    }
    const { data, error } = await query.maybeSingle();
    if (error) throw quoteDatabaseError(error);
    if (!data || data.role !== role) throw new ForbiddenException("這個帳號尚未開通 QuoteFlow，請聯絡管理員。");
    return { organizationId, accountId: String(data.id), name: String(data.name), role, canViewCost: role !== "sales" || Boolean(data.can_view_cost), actorUserId: userId, kind: userId ? "authenticated" : "demo" };
  }
  async mutate(access: QuoteAccess, operation: string, target: string | null, payload: RecordData) {
    return this.rpc("quoteflow_mutate", { org: access.organizationId, actor: access.accountId, operation, target, payload });
  }
  async quote(access: QuoteAccess, id: string) {
    let query = this.database.from("quoteflow_quotes").select("*").eq("organization_id", access.organizationId).eq("id", id);
    if (access.role === "sales") query = query.eq("owner_id", access.accountId);
    const { data, error } = await query.maybeSingle();
    if (error) throw quoteDatabaseError(error);
    if (!data) throw new NotFoundException("找不到這份報價。");
    return data as RecordData;
  }
}
