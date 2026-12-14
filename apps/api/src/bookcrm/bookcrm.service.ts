import { BadRequestException, ForbiddenException, HttpException, Injectable, NotFoundException, ServiceUnavailableException, UnauthorizedException } from "@nestjs/common";
import { BookCrmRepository } from "./bookcrm.repository.js";
import type { AvailabilityQuery, BookCrmAccess, BookCrmRole, BookingInput, CustomerInput, ExceptionInput, NoteInput, RescheduleInput, ServiceInput, SnapshotQuery, TransitionInput } from "./bookcrm.types.js";
import type { ManagementInput, QuoteQuery } from "./bookcrm-management.js";

@Injectable()
export class BookCrmService {
  constructor(private readonly repository: BookCrmRepository) {}

  async createDemoSandbox(client: string) {
    await this.rateLimit("sandbox", client, 5, 3600);
    return this.repository.createDemoSandbox();
  }

  switchDemoActor(control: string | undefined, role: BookCrmRole, seat: "A" | "B") {
    return this.repository.switchDemoActor(control, role, seat);
  }

  async getDemoSession(token: string | undefined) {
    if (!token) throw new UnauthorizedException({ code: "BOOKCRM_SESSION_MISSING", message: "尚未建立體驗工作區。" });
    const access = await this.repository.resolveDemoAccess(token);
    if (!access) throw new UnauthorizedException({ code: "BOOKCRM_SANDBOX_EXPIRED", message: "這次體驗已到期。" });
    return { organizationId: access.organizationId, kind: "demo", role: access.role };
  }

  async getAuthenticatedSession(userId: string, organizationId?: string) {
    const workspace = await this.repository.findAuthenticatedWorkspace(userId, organizationId);
    if (!workspace) throw new NotFoundException({ code: "BOOKCRM_WORKSPACE_MISSING", message: "尚未加入 BookCRM 店家。" });
    const access = await this.repository.resolveAuthenticatedAccess(userId, workspace.organizationId, workspace.role);
    return { organizationId: access.organizationId, role: access.role, kind: "authenticated" };
  }

  getSnapshot(access: BookCrmAccess, query: SnapshotQuery) {
    return this.repository.getSnapshot(access, query);
  }

  getAvailability(access: BookCrmAccess, query: AvailabilityQuery) {
    this.assertBranch(access, query.branchId);
    return this.repository.getAvailability(access, query);
  }

  async createAppointment(access: BookCrmAccess, input: BookingInput) {
    this.requireRole(access, ["customer", "manager", "admin"]);
    this.assertBranch(access, input.branchId);
    const customerId = access.role === "customer" ? access.customerId : input.customerId;
    if (!customerId) throw new BadRequestException({ code: "BOOKCRM_CUSTOMER_REQUIRED", message: "請選擇顧客。" });
    if (access.role === "customer" && input.customerId && input.customerId !== access.customerId) throw new ForbiddenException("只能替自己預約");
    const service = await this.repository.getService(access, input.serviceId);
    if (!service || !service.active) throw new BadRequestException({ code: "BOOKCRM_SERVICE_UNAVAILABLE", message: "這項服務目前無法預約。" });
    if (access.role === "customer" && !service.online_bookable) throw new BadRequestException("這項服務請洽店家預約");
    if (access.role === "customer" && service.deposit_required) {
      throw new ServiceUnavailableException({ code: "BOOKCRM_PAYMENT_NOT_CONNECTED", message: "線上付款尚未連接，這項服務請洽店家預約。" });
    }
    await this.rateLimit("booking", `${access.organizationId}:${access.customerId ?? access.actorUserId ?? access.role}`, 30, 60);
    return this.repository.createAppointment(access, input, customerId);
  }

  transition(access: BookCrmAccess, appointmentId: string, input: TransitionInput) {
    this.requireRole(access, ["staff", "manager", "admin"]);
    return this.repository.transition(access, appointmentId, input);
  }

  reschedule(access: BookCrmAccess, appointmentId: string, input: RescheduleInput) {
    this.requireRole(access, ["customer", "staff", "manager", "admin"]);
    if (access.role === "staff" && input.staffId !== access.staffId) {
      throw new ForbiddenException("員工只能改期自己的預約。");
    }
    return this.repository.reschedule(access, appointmentId, input);
  }

  cancel(access: BookCrmAccess, appointmentId: string, reason: string) {
    this.requireRole(access, ["customer", "manager", "admin"]);
    return this.repository.cancel(access, appointmentId, reason);
  }

  saveNote(access: BookCrmAccess, customerId: string, input: NoteInput) {
    this.requireRole(access, ["staff", "manager", "admin"]);
    if (access.role === "staff" && input.sensitive) throw new ForbiddenException("敏感備註需由店長處理");
    return this.repository.saveNote(access, customerId, input);
  }

  recordPayment(access: BookCrmAccess, appointmentId: string, amount: number) {
    this.requireRole(access, ["manager", "admin"]);
    return this.repository.recordPayment(access, appointmentId, amount);
  }

  refundPayment(access: BookCrmAccess, paymentId: string, amount: number, reason: string) {
    this.requireRole(access, ["manager", "admin"]);
    return this.repository.refundPayment(access, paymentId, amount, reason);
  }

  createCustomer(access: BookCrmAccess, input: CustomerInput) {
    this.requireRole(access, ["manager", "admin"]);
    return this.repository.createCustomer(access, input);
  }

  createException(access: BookCrmAccess, input: ExceptionInput) {
    this.requireRole(access, ["manager", "admin"]);
    this.assertBranch(access, input.branchId);
    return this.repository.createException(access, input);
  }

  updateService(access: BookCrmAccess, serviceId: string, input: ServiceInput) {
    this.requireRole(access, ["manager", "admin"]);
    return this.repository.updateService(access, serviceId, input);
  }

  assignMembership(access: BookCrmAccess, customerId: string, planId: string) {
    this.requireRole(access,["manager","admin"]);
    return this.repository.assignMembership(access,customerId,planId);
  }

  sellPackage(access: BookCrmAccess, customerId: string, packageId: string) {
    this.requireRole(access,["manager","admin"]);
    return this.repository.sellPackage(access,customerId,packageId);
  }

  adjustPoints(access: BookCrmAccess, customerId: string, delta: number, reason: string) {
    this.requireRole(access,["manager","admin"]);
    return this.repository.adjustPoints(access,customerId,delta,reason);
  }

  quote(access:BookCrmAccess,input:QuoteQuery) {
    this.requireRole(access,["customer","manager","admin"]);
    if(access.role==="customer" && input.customerId && input.customerId!==access.customerId) throw new ForbiddenException("只能查詢自己的預約金額");
    const customerId=access.role==="customer" ? access.customerId : input.customerId;
    if(!customerId) throw new BadRequestException("請選擇顧客");
    return this.repository.quote(access,input,customerId);
  }

  manage(access:BookCrmAccess,input:ManagementInput) {
    this.requireRole(access,input.kind==="recommendation"?["staff","manager","admin"]:["manager","admin"]);
    if(["brand","branch","staff","capability","membership_plan","account_link"].includes(input.kind)) this.requireRole(access,["admin"]);
    if("branchId" in input) this.assertBranch(access,input.branchId);
    return this.repository.manage(access,input);
  }

  requestRevisit(access:BookCrmAccess,customerId:string) {
    this.requireRole(access,["manager","admin"]);
    return this.repository.requestRevisit(access,customerId);
  }

  private requireRole(access: BookCrmAccess, allowed: BookCrmRole[]) {
    if (!allowed.includes(access.role)) throw new ForbiddenException({ code: "BOOKCRM_PERMISSION_DENIED", message: "你的角色無法執行這個操作。" });
  }

  private assertBranch(access: BookCrmAccess, branchId: string) {
    if ((access.role === "manager" || access.role === "staff") && !access.branchIds.includes(branchId)) {
      throw new ForbiddenException({ code: "BOOKCRM_BRANCH_DENIED", message: "你無法操作這間分店。" });
    }
  }

  private async rateLimit(scope: string, subject: string, limit: number, windowSeconds: number) {
    const result = await this.repository.consumeRateLimit(scope, subject, limit, windowSeconds);
    if (!result.allowed) throw new HttpException({ code: "BOOKCRM_RATE_LIMITED", message: "操作太快了，請稍後再試。", retryAfterSeconds: result.retryAfterSeconds }, 429);
  }
}
