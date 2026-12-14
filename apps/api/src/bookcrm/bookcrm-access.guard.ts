import { CanActivate, ExecutionContext, ForbiddenException, Injectable, UnauthorizedException } from "@nestjs/common";
import { extractBearerToken } from "@qingyu/auth";
import type { Request } from "express";
import { z } from "zod";
import { SupabaseService } from "../supabase/supabase.service.js";
import { BookCrmRepository } from "./bookcrm.repository.js";
import { bookCrmRoleSchema } from "./bookcrm.types.js";

@Injectable()
export class BookCrmAccessGuard implements CanActivate {
  constructor(private readonly repository: BookCrmRepository, private readonly supabase: SupabaseService) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const request = context.switchToHttp().getRequest<Request>();
    const parsedId = z.string().uuid().safeParse(request.params.organizationId);
    if (!parsedId.success) throw new UnauthorizedException({ code: "BOOKCRM_AUTH_REQUIRED", message: "請重新開啟工作區。" });
    const organizationId = parsedId.data;
    const token = request.header("x-bookcrm-demo-token");
    if (token) {
      const parsedRole = bookCrmRoleSchema.safeParse(request.header("x-bookcrm-role") ?? "customer");
      if (!parsedRole.success) throw new ForbiddenException("無效的工作視角");
      const access = await this.repository.resolveDemoAccess(token, parsedRole.data);
      if (!access) throw new UnauthorizedException({ code: "BOOKCRM_SANDBOX_EXPIRED", message: "這次體驗已到期，請開啟新的工作區。" });
      if (access.organizationId !== organizationId) throw new ForbiddenException({ code: "BOOKCRM_TENANT_DENIED", message: "你無法開啟這個工作區。" });
      request.bookcrmAccess = access;
      return true;
    }
    const bearer = extractBearerToken(request.header("authorization"));
    if (!bearer) throw new UnauthorizedException({ code: "BOOKCRM_AUTH_REQUIRED", message: "請先登入。" });
    const user = await this.supabase.getUser(bearer);
    if (!user) throw new UnauthorizedException("登入已過期");
    const role = await this.supabase.getMembershipRole(user.id, organizationId);
    if (!role) throw new ForbiddenException({ code: "BOOKCRM_TENANT_DENIED", message: "你無法開啟這個工作區。" });
    request.auth = { userId: user.id, email: user.email ?? null };
    request.bookcrmAccess = await this.repository.resolveAuthenticatedAccess(user.id, organizationId, role);
    return true;
  }
}
