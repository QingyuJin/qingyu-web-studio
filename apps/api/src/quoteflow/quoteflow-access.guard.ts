import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { extractBearerToken } from "@qingyu/auth";
import type { Request } from "express";
import { z } from "zod";
import { SupabaseService } from "../supabase/supabase.service.js";
import { QuoteFlowRepository } from "./quoteflow.repository.js";
import { quoteRoleSchema } from "./quoteflow.types.js";

@Injectable()
export class QuoteFlowAccessGuard implements CanActivate {
  constructor(private readonly repository: QuoteFlowRepository, private readonly supabase: SupabaseService) {}
  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const org = z.string().uuid().safeParse(request.params.organizationId);
    if (!org.success) throw new UnauthorizedException("請重新開啟工作區。");
    const token = request.header("x-quoteflow-demo-token");
    if (token) {
      const sandbox = await this.repository.sandbox(token);
      if (!sandbox) throw new UnauthorizedException("這次體驗已到期，請重新開始。");
      if (sandbox.organization_id !== org.data) throw new ForbiddenException("無法開啟其他工作區。");
      const role = quoteRoleSchema.safeParse(request.header("x-quoteflow-role") ?? "sales");
      if (!role.success) throw new ForbiddenException("無效的工作視角。");
      request.quoteflowAccess = await this.repository.access(org.data, role.data, null);
    } else {
      const bearer = extractBearerToken(request.header("authorization"));
      const user = bearer ? await this.supabase.getUser(bearer) : null;
      if (!user) throw new UnauthorizedException("請先登入。");
      const membership = await this.supabase.getMembershipRole(user.id, org.data);
      if (!membership || membership === "customer") throw new ForbiddenException("無法開啟這個工作區。");
      const role = membership === "staff" ? "sales" : membership;
      if (!await this.supabase.hasPermission(user.id, org.data, "quoteflow.access")) throw new ForbiddenException("尚未開通 QuoteFlow。");
      request.quoteflowAccess = await this.repository.access(org.data, role, user.id);
      if (role === "sales") request.quoteflowAccess.canViewCost = request.quoteflowAccess.canViewCost && await this.supabase.hasPermission(user.id, org.data, "quoteflow.cost.read");
    }
    await this.repository.rateLimit("workspace", `${org.data}:${request.quoteflowAccess.accountId}`, 180);
    return true;
  }
}
