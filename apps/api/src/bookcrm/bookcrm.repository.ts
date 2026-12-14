import { createHash, randomBytes } from "node:crypto";
import { ForbiddenException, Inject, Injectable, NotFoundException } from "@nestjs/common";
import type { ApiEnvironment } from "@qingyu/config/api";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { API_ENVIRONMENT } from "../environment.js";
import { bookCrmDatabaseError } from "./bookcrm.errors.js";
import { parseDemoActor, signDemoActor } from "./bookcrm-proxy.js";
import type { AppointmentRecord, AvailabilityQuery, BookCrmAccess, BookCrmRole, BookingInput, CustomerInput, ExceptionInput, NoteInput, RescheduleInput, ServiceInput, SnapshotQuery, TransitionInput } from "./bookcrm.types.js";
import type { ManagementInput, QuoteQuery } from "./bookcrm-management.js";

const noId = "00000000-0000-0000-0000-000000000000";

function dataRows(result: { data: unknown; error: unknown }): Array<Record<string, unknown>> {
  if (result.error) throw bookCrmDatabaseError(result.error);
  return Array.isArray(result.data) ? result.data as Array<Record<string, unknown>> : [];
}

@Injectable()
export class BookCrmRepository {
  readonly database: SupabaseClient;

  constructor(@Inject(API_ENVIRONMENT) private readonly environment: ApiEnvironment) {
    this.database = createClient(environment.SUPABASE_URL, environment.SUPABASE_SERVICE_ROLE_KEY, {
      auth: { autoRefreshToken: false, persistSession: false },
    });
  }

  static hashToken(token: string): string {
    return createHash("sha256").update(token, "utf8").digest("hex");
  }

  async consumeRateLimit(scope: string, subject: string, limit: number, windowSeconds: number) {
    const { data, error } = await this.database.rpc("floworder_consume_rate_limit", {
      request_scope: `bookcrm:${scope}`,
      request_subject_hash: BookCrmRepository.hashToken(subject),
      max_requests: limit,
      window_seconds: windowSeconds,
    });
    if (error) throw bookCrmDatabaseError(error);
    return data as { allowed: boolean; retryAfterSeconds: number };
  }

  async createDemoSandbox() {
    const control = randomBytes(32).toString("base64url");
    const hash = BookCrmRepository.hashToken(control);
    const { data, error } = await this.database.rpc("bookcrm_create_demo_sandbox", {
      requested_token_hash: hash,
      ttl_minutes: this.environment.BOOKCRM_DEMO_TTL_MINUTES,
    });
    if (error) throw bookCrmDatabaseError(error);
    return { ...(data as Record<string, unknown>), control,
      token: signDemoActor(hash, "customer", "A", this.environment.BOOKCRM_PROXY_SECRET) };
  }

  async switchDemoActor(control: string | undefined, role: BookCrmRole, seat: "A" | "B") {
    if (!control || !/^[A-Za-z0-9_-]{43}$/.test(control)) throw new ForbiddenException("需要體驗主持人權限");
    const hash = BookCrmRepository.hashToken(control);
    const sandbox = await this.lookupSandbox(hash);
    if (!sandbox) throw new ForbiddenException("體驗工作區不存在或已過期");
    return { organizationId: sandbox.organization_id, expiresAt: sandbox.expires_at, role,
      token: signDemoActor(hash, role, seat, this.environment.BOOKCRM_PROXY_SECRET) };
  }

  private async lookupSandbox(hash: string) {
    const result = await this.database.from("bookcrm_demo_sandboxes")
      .select("organization_id,expires_at").eq("token_hash", hash).maybeSingle();
    if (result.error) throw bookCrmDatabaseError(result.error);
    if (!result.data || Date.parse(String(result.data.expires_at)) <= Date.now()) return null;
    return result.data;
  }

  async resolveDemoAccess(token: string, requestedRole?: BookCrmRole): Promise<BookCrmAccess | null> {
    const actor = parseDemoActor(token, this.environment.BOOKCRM_PROXY_SECRET);
    if (!actor) return null;
    const { hash, role, seat } = actor;
    if (requestedRole && requestedRole !== role) throw new ForbiddenException("請先切換體驗視角");
    const sandbox = await this.lookupSandbox(hash);
    if (!sandbox) return null;
    const organizationId = String(sandbox.organization_id);
    const [customer, staff, branches] = await Promise.all([
      this.database.from("bookcrm_customers").select("id").eq("organization_id", organizationId)
        .eq("email", seat === "B" ? "member002@mori.example" : "member001@mori.example").single(),
      this.database.from("bookcrm_staff_profiles").select("id").eq("organization_id", organizationId).eq("display_name", "Amy").single(),
      this.database.from("bookcrm_branches").select("id").eq("organization_id", organizationId),
    ]);
    if (customer.error || staff.error || branches.error) throw bookCrmDatabaseError(customer.error ?? staff.error ?? branches.error);
    return {
      kind: "demo", organizationId, actorUserId: null, role,
      customerId: role === "customer" ? String(customer.data.id) : null,
      staffId: role === "staff" ? String(staff.data.id) : null,
      branchIds: dataRows(branches).map((branch) => String(branch.id)),
    };
  }

  async findAuthenticatedWorkspace(userId: string, organizationId?: string) {
    let query = this.database.from("organization_memberships")
      .select("organization_id,role:roles!organization_memberships_role_id_fkey(slug)")
      .eq("user_id", userId).order("created_at").limit(1);
    if (organizationId) query = query.eq("organization_id", organizationId);
    const result = await query.maybeSingle();
    if (result.error) throw bookCrmDatabaseError(result.error);
    if (!result.data) return null;
    const row = result.data as unknown as { organization_id: string; role: { slug: string } };
    return { organizationId: row.organization_id, role: row.role.slug };
  }

  async resolveAuthenticatedAccess(userId: string, organizationId: string, membershipRole: string): Promise<BookCrmAccess> {
    if (!["customer", "staff", "manager", "admin"].includes(membershipRole)) throw new ForbiddenException("沒有 BookCRM 使用權限");
    const role = membershipRole as BookCrmRole;
    const [customer, staff] = await Promise.all([
      this.database.from("bookcrm_customers").select("id").eq("organization_id", organizationId).eq("user_id", userId).maybeSingle(),
      this.database.from("bookcrm_staff_profiles").select("id").eq("organization_id", organizationId).eq("user_id", userId).eq("active", true).maybeSingle(),
    ]);
    if (customer.error || staff.error) throw bookCrmDatabaseError(customer.error ?? staff.error);
    const staffId = staff.data ? String(staff.data.id) : null;
    const branches = role === "admin"
      ? await this.database.from("bookcrm_branches").select("id").eq("organization_id", organizationId)
      : await this.database.from("bookcrm_staff_branches").select("branch_id").eq("organization_id", organizationId).eq("staff_id", staffId ?? noId);
    if ((role === "customer" && !customer.data) || ((role === "staff" || role === "manager") && !staffId)) {
      throw new ForbiddenException({ code: "BOOKCRM_PROFILE_REQUIRED", message: "請先由管理員設定顧客或員工資料。" });
    }
    return {
      kind: "authenticated", organizationId, actorUserId: userId, role,
      customerId: customer.data ? String(customer.data.id) : null,
      staffId,
      branchIds: dataRows(branches).map((branch) => String(branch.id ?? branch.branch_id)),
    };
  }

  async getSnapshot(access: BookCrmAccess, filters: SnapshotQuery) {
    const org = access.organizationId;
    const isTeam = access.role !== "customer";
    const isManager = access.role === "manager" || access.role === "admin";
    let appointmentsQuery = this.database.from("bookcrm_appointments").select("*").eq("organization_id", org).order("created_at", { ascending: false }).limit(100);
    if (access.role === "customer") appointmentsQuery = appointmentsQuery.eq("customer_id", access.customerId ?? noId);
    if (access.role === "staff") appointmentsQuery = appointmentsQuery.eq("staff_id", access.staffId ?? noId);
    if (access.role === "manager") appointmentsQuery = appointmentsQuery.in("branch_id", access.branchIds.length ? access.branchIds : [noId]);
    if (filters.appointmentSearch) {
      const found = await this.rpc("bookcrm_find_appointments",{target_organization_id:org,target_search:filters.appointmentSearch});
      const foundIds = (found as Array<{id:string}>).map((item)=>item.id);
      appointmentsQuery=appointmentsQuery.in("id",foundIds.length ? foundIds : [noId]);
    }
    appointmentsQuery=appointmentsQuery.range(filters.appointmentPage*100,filters.appointmentPage*100+99);
    const appointments = dataRows(await appointmentsQuery);
    const scopedCustomerIds = [...new Set(appointments.map((item) => String(item.customer_id)))];
    const customersQuery = this.database.rpc("bookcrm_search_customers", {
      target_organization_id: org,
      target_staff_id: access.role === "staff" ? access.staffId ?? noId : null,
      target_customer_id: access.role === "customer" ? access.customerId ?? noId : null,
      target_search: filters.search ?? "", target_due: filters.due === "true", target_page: filters.page,
    });
    let schedulesQuery = this.database.from("bookcrm_schedules").select("*").eq("organization_id",org).in("branch_id",access.branchIds.length ? access.branchIds : [noId]).eq("active",true);
    let exceptionsQuery = this.database.from("bookcrm_schedule_exceptions").select("*").eq("organization_id",org).in("branch_id",access.branchIds.length ? access.branchIds : [noId]).gte("ends_at",new Date().toISOString()).order("starts_at");
    if (access.role === "staff") {
      schedulesQuery = schedulesQuery.eq("staff_id",access.staffId ?? noId);
      exceptionsQuery = exceptionsQuery.or(`staff_id.eq.${access.staffId ?? noId},staff_id.is.null`);
    }
    const [organization, branches, staff, services, capabilities, customersResult, plans, packages, policies, schedules, exceptions, appointmentCustomers] = await Promise.all([
      this.database.from("organizations").select("id,name").eq("id", org).single(),
      this.database.from("bookcrm_branches").select("*").eq("organization_id", org).eq("active", true).order("code"),
      this.database.from("bookcrm_staff_profiles").select("id,display_name,title,active").eq("organization_id", org).eq("active", true).order("display_name"),
      this.database.from("bookcrm_services").select("*").eq("organization_id", org).order("created_at"),
      this.database.from("bookcrm_staff_services").select("staff_id,service_id").eq("organization_id", org).eq("active", true),
      customersQuery,
      this.database.from("bookcrm_membership_plans").select("*").eq("organization_id", org).order("level"),
      this.database.from("bookcrm_packages").select("*").eq("organization_id", org).eq("active", true),
      this.database.from("bookcrm_booking_policies").select("*").eq("organization_id", org),
      isTeam ? schedulesQuery : Promise.resolve({ data: [], error: null }),
      isTeam ? exceptionsQuery : Promise.resolve({ data: [], error: null }),
      this.database.from("bookcrm_customers").select("id,display_name").eq("organization_id", org).in("id", scopedCustomerIds.length ? scopedCustomerIds : [noId]),
    ]);
    if (organization.error) throw bookCrmDatabaseError(organization.error);
    if (customersResult.error) throw bookCrmDatabaseError(customersResult.error);
    const customersPage = customersResult.data as { customers: Array<Record<string,unknown>>; count: number };
    const customers = customersPage.customers;
    const customerIds = customers.map((item) => String(item.id));
    const ids = customerIds.length ? customerIds : [noId];
    const [memberships, customerPackages, points, notes, customerStats] = await Promise.all([
      this.database.from("bookcrm_memberships").select("*").eq("organization_id", org).in("customer_id", ids),
      this.database.from("bookcrm_customer_packages").select("*").eq("organization_id", org).in("customer_id", ids),
      this.database.from("bookcrm_points_ledger").select("*").eq("organization_id", org).in("customer_id", ids).order("created_at", { ascending: false }).limit(500),
      isTeam ? this.database.from("bookcrm_customer_notes").select("*").eq("organization_id", org).in("customer_id", ids).in("sensitive",isManager ? [true,false] : [false]).order("created_at", { ascending: false }) : Promise.resolve({ data: [], error: null }),
      this.database.rpc("bookcrm_customer_summaries", { target_organization_id: org, target_customer_ids: ids }),
    ]);
    const customerPackageRows = dataRows(customerPackages);
    const packageIds = customerPackageRows.map((item) => String(item.id));
    const [packageLedger, analytics, auditLogs] = await Promise.all([
      this.database.from("bookcrm_package_transactions").select("*").eq("organization_id", org).in("customer_package_id", packageIds.length ? packageIds : [noId]),
      isManager ? this.database.rpc("bookcrm_analytics", {
        target_organization_id: org,
        target_from: filters.from ? `${filters.from}T00:00:00+08:00` : new Date(Date.now() - 30 * 86400000).toISOString(),
        target_to: filters.to ? `${filters.to}T23:59:59+08:00` : new Date().toISOString(),
        include_staff: access.role === "admin",
        target_branch_ids: access.role === "manager" ? access.branchIds : null,
      }) : Promise.resolve({ data: null, error: null }),
      access.role === "admin" ? this.database.from("audit_logs").select("id,action,target_type,target_id,metadata,created_at").eq("organization_id", org).like("action", "bookcrm.%").order("created_at", { ascending: false }).limit(100) : Promise.resolve({ data: [], error: null }),
    ]);
    if (analytics.error || customerStats.error) throw bookCrmDatabaseError(analytics.error ?? customerStats.error);
    const appointmentIds=appointments.map((item)=>String(item.id));
    const empty={data:[],error:null};
    const [payments,history,resources,requirements,staffBranches,hours,notificationJobs,packageItems,noteRevisions] = await Promise.all([
      access.role!=="staff" ? this.database.from("bookcrm_payments").select("id,appointment_id,provider,provider_mode,amount,status,transaction_id,paid_at,created_at").eq("organization_id",org).in("appointment_id",appointmentIds.length?appointmentIds:[noId]) : Promise.resolve(empty),
      this.database.from("bookcrm_appointment_status_history").select("id,appointment_id,action,to_status,actor_type,reason,metadata,created_at").eq("organization_id",org).in("appointment_id",appointmentIds.length?appointmentIds:[noId]).order("created_at"),
      isManager ? this.database.from("bookcrm_resources").select("*").eq("organization_id",org).in("branch_id",access.branchIds.length?access.branchIds:[noId]) : Promise.resolve(empty),
      isManager ? this.database.from("bookcrm_service_resources").select("service_id,resource_id,required").eq("organization_id",org) : Promise.resolve(empty),
      this.database.from("bookcrm_staff_branches").select("staff_id,branch_id").eq("organization_id",org),
      isManager ? this.database.from("bookcrm_branch_hours").select("*").eq("organization_id",org).in("branch_id",access.branchIds.length?access.branchIds:[noId]) : Promise.resolve(empty),
      isManager ? this.database.from("bookcrm_notification_jobs").select("id,customer_id,template,channel,status,last_error,scheduled_for,sent_at").eq("organization_id",org).order("created_at",{ascending:false}).limit(50) : Promise.resolve(empty),
      this.database.from("bookcrm_package_items").select("package_id,service_id,quantity").eq("organization_id",org),
      isTeam ? this.database.from("bookcrm_customer_note_revisions").select("id,note_id,body,edited_by_name,created_at").eq("organization_id",org).in("note_id",dataRows(notes).map((item)=>String(item.id)).concat(noId)) : Promise.resolve(empty),
    ]);
    const paymentRows=dataRows(payments);
    const refunds=access.role!=="staff" ? await this.database.from("bookcrm_refunds").select("id,payment_id,amount,reason,status,refunded_at").eq("organization_id",org).in("payment_id",paymentRows.map((item)=>String(item.id)).concat(noId)) : empty;
    return {
      organization: organization.data,
      kind: access.kind, role: access.role, currentCustomerId: access.customerId, currentStaffId: access.staffId,
      branches: dataRows(branches), staff: dataRows(staff), services: dataRows(services), staffServices: dataRows(capabilities),
      appointments, customers, appointmentCustomers: dataRows(appointmentCustomers), customerCount: customersPage.count, customerPage: filters.page,
      memberships: dataRows(memberships), membershipPlans: dataRows(plans), packages: dataRows(packages),
      customerPackages: customerPackageRows, packageTransactions: dataRows(packageLedger), pointsLedger: dataRows(points),
      customerNotes: dataRows(notes), customerStats: customerStats.data,
      policies: dataRows(policies), schedules: dataRows(schedules), exceptions: dataRows(exceptions),
      analytics: analytics.data, auditLogs: dataRows(auditLogs),
      appointmentPage:filters.appointmentPage,payments:paymentRows,refunds:dataRows(refunds),appointmentHistory:dataRows(history),
      resources:dataRows(resources),serviceResources:dataRows(requirements),staffBranches:dataRows(staffBranches),branchHours:dataRows(hours),notificationJobs:dataRows(notificationJobs),packageItems:dataRows(packageItems),noteRevisions:dataRows(noteRevisions),
      integrations: { line: access.kind !== "demo" && Boolean(this.environment.LINE_CHANNEL_ACCESS_TOKEN), email: access.kind !== "demo" && Boolean(this.environment.RESEND_API_KEY && this.environment.EMAIL_FROM), onlinePayment: false },
      generatedAt: new Date().toISOString(),
    };
  }

  async getAvailability(access: BookCrmAccess, input: AvailabilityQuery) {
    const { data, error } = await this.database.rpc("bookcrm_available_slots", {
      target_organization_id: access.organizationId, target_branch_id: input.branchId,
      target_service_id: input.serviceId, target_date: input.date, target_staff_id: input.staffId ?? null,
      target_public_only: access.role==="customer",target_walk_in:access.role!=="customer" && input.walkIn==="true",
    });
    if (error) throw bookCrmDatabaseError(error);
    return data;
  }

  async getService(access: BookCrmAccess, serviceId: string) {
    const result = await this.database.from("bookcrm_services").select("id,active,online_bookable,deposit_required").eq("organization_id", access.organizationId).eq("id", serviceId).maybeSingle();
    if (result.error) throw bookCrmDatabaseError(result.error);
    return result.data as { id: string; active: boolean; online_bookable: boolean; deposit_required: boolean } | null;
  }

  async getAppointment(access: BookCrmAccess, appointmentId: string): Promise<AppointmentRecord> {
    const result = await this.database.from("bookcrm_appointments").select("*").eq("organization_id", access.organizationId).eq("id", appointmentId).maybeSingle();
    if (result.error) throw bookCrmDatabaseError(result.error);
    if (!result.data) throw new NotFoundException({ code: "BOOKCRM_APPOINTMENT_NOT_FOUND", message: "找不到這筆預約。" });
    const row = result.data as AppointmentRecord;
    if ((access.role === "customer" && row.customer_id !== access.customerId)
      || (access.role === "staff" && row.staff_id !== access.staffId)
      || (access.role === "manager" && !access.branchIds.includes(row.branch_id))) {
      throw new ForbiddenException({ code: "BOOKCRM_ACCESS_DENIED", message: "你無法操作這筆預約。" });
    }
    return row;
  }

  async createAppointment(access: BookCrmAccess, input: BookingInput, customerId: string) {
    return this.rpc("bookcrm_create_appointment", {
      target_organization_id: access.organizationId, target_branch_id: input.branchId,
      target_customer_id: customerId, target_staff_id: input.staffId, target_service_id: input.serviceId,
      target_starts_at: input.startsAt, target_source: access.role === "customer" ? "web" : input.source,
      target_created_by: access.role, target_notes: input.notes ?? null, target_idempotency_key: input.idempotencyKey,
    });
  }

  async transition(access: BookCrmAccess, appointmentId: string, input: TransitionInput) {
    await this.getAppointment(access, appointmentId);
    if (access.role === "staff") {
      return this.staffAction(access, appointmentId, null, input.status, input.note ?? null);
    }
    return this.rpc("bookcrm_transition_appointment", {
      target_organization_id: access.organizationId, target_appointment_id: appointmentId,
      target_status: input.status, target_actor_type: access.role, target_actor_id: access.actorUserId ?? access.staffId,
      target_note: input.note ?? null,
    });
  }

  async reschedule(access: BookCrmAccess, appointmentId: string, input: RescheduleInput) {
    await this.getAppointment(access, appointmentId);
    if (access.role === "staff") {
      return this.staffAction(access, appointmentId, input.startsAt, null, input.reason);
    }
    return this.rpc("bookcrm_reschedule_appointment", {
      target_organization_id: access.organizationId, target_appointment_id: appointmentId,
      target_starts_at: input.startsAt, target_staff_id: input.staffId,
      target_actor_type: access.role, target_actor_id: access.actorUserId ?? access.customerId,
      target_reason: input.reason,
    });
  }

  private staffAction(access: BookCrmAccess, appointmentId: string, startsAt: string | null, status: string | null, note: string | null) {
    return this.rpc("bookcrm_staff_action", {
      target_organization_id: access.organizationId, target_appointment_id: appointmentId,
      target_staff_id: access.staffId, target_actor_id: access.actorUserId ?? access.staffId,
      target_starts_at: startsAt, target_status: status, target_note: note,
    });
  }

  async cancel(access: BookCrmAccess, appointmentId: string, reason: string) {
    await this.getAppointment(access, appointmentId);
    return this.rpc("bookcrm_cancel_appointment", {
      target_organization_id: access.organizationId, target_appointment_id: appointmentId,
      target_actor_type: access.role, target_actor_id: access.actorUserId ?? access.customerId,
      target_reason: reason,
    });
  }

  async saveNote(access: BookCrmAccess, customerId: string, input: NoteInput) {
    if (access.role === "staff") {
      const result = await this.database.from("bookcrm_appointments").select("id").eq("organization_id", access.organizationId)
        .eq("customer_id", customerId).eq("staff_id", access.staffId ?? noId).limit(1);
      if (dataRows(result).length === 0) throw new ForbiddenException("沒有這位顧客的服務權限");
    }
    return this.rpc("bookcrm_save_note", {
      target_organization_id: access.organizationId, target_customer_id: customerId,
      target_note_id: input.noteId ?? null, target_body: input.body, target_sensitive: input.sensitive,
      target_actor_id: access.actorUserId, target_actor_name: access.role,
    });
  }

  async recordPayment(access: BookCrmAccess, appointmentId: string, amount: number) {
    await this.getAppointment(access, appointmentId);
    return this.rpc("bookcrm_record_onsite_payment", {
      target_organization_id: access.organizationId, target_appointment_id: appointmentId,
      target_amount: amount, target_operator_id: access.actorUserId,
    });
  }

  async refundPayment(access: BookCrmAccess, paymentId: string, amount: number, reason: string) {
    const payment=await this.database.from("bookcrm_payments").select("appointment_id").eq("organization_id",access.organizationId).eq("id",paymentId).maybeSingle();
    if (payment.error) throw bookCrmDatabaseError(payment.error);
    if (!payment.data) throw new NotFoundException("找不到這笔收款");
    await this.getAppointment(access,String(payment.data.appointment_id));
    return this.rpc("bookcrm_refund_onsite_payment", {
      target_organization_id: access.organizationId, target_payment_id: paymentId,
      target_amount: amount, target_reason: reason, target_operator_id: access.actorUserId,
    });
  }

  async createCustomer(access: BookCrmAccess, input: CustomerInput) {
    return this.rpc("bookcrm_create_customer", {
      target_organization_id: access.organizationId, target_name: input.displayName,
      target_phone: input.phone, target_email: input.email ?? null, target_tags: input.tags,
      target_actor_id: access.actorUserId,
    });
  }

  async createException(access: BookCrmAccess, input: ExceptionInput) {
    return this.rpc("bookcrm_create_exception", {
      target_organization_id: access.organizationId, target_branch_id: input.branchId,
      target_staff_id: input.staffId, target_starts_at: input.startsAt, target_ends_at: input.endsAt,
      target_type: input.type, target_reason: input.reason, target_actor_id: access.actorUserId,
    });
  }

  async updateService(access: BookCrmAccess, serviceId: string, input: ServiceInput) {
    return this.rpc("bookcrm_update_service", {
      target_organization_id: access.organizationId, target_service_id: serviceId,
      target_payload: input, target_actor_id: access.actorUserId,
    });
  }

  async assignMembership(access: BookCrmAccess, customerId: string, planId: string) {
    return this.rpc("bookcrm_assign_membership", { target_organization_id:access.organizationId, target_customer_id:customerId, target_plan_id:planId, target_actor_id:access.actorUserId });
  }

  async sellPackage(access: BookCrmAccess, customerId: string, packageId: string) {
    return this.rpc("bookcrm_sell_package", { target_organization_id:access.organizationId, target_customer_id:customerId, target_package_id:packageId, target_actor_id:access.actorUserId });
  }

  async adjustPoints(access: BookCrmAccess, customerId: string, delta: number, reason: string) {
    return this.rpc("bookcrm_adjust_points", { target_organization_id:access.organizationId, target_customer_id:customerId, target_delta:delta, target_reason:reason, target_actor_id:access.actorUserId });
  }

  async quote(access:BookCrmAccess,input:QuoteQuery,customerId:string) {
    return this.rpc("bookcrm_quote",{target_organization_id:access.organizationId,target_customer_id:customerId,target_service_id:input.serviceId,target_staff_id:input.staffId});
  }

  async manage(access:BookCrmAccess,input:ManagementInput) {
    if (input.kind === "account_link") {
      if (access.kind === "demo") throw new ForbiddenException("體驗工作區不連接真實帳號");
      return this.rpc("bookcrm_link_profile",{target_organization_id:access.organizationId,target_kind:input.profileType,target_profile_id:input.profileId,target_user_id:input.userId,target_actor_id:access.actorUserId});
    }
    if(access.role==="staff" && input.kind==="recommendation") {
      const served=await this.database.from("bookcrm_appointments").select("id").eq("organization_id",access.organizationId).eq("staff_id",access.staffId??noId).eq("customer_id",input.customerId).limit(1);
      if(!dataRows(served).length) throw new ForbiddenException("沒有這位顧客的服務權限");
    }
    if (access.role==="manager" && input.kind==="resource_requirement") {
      const result=await this.database.from("bookcrm_resources").select("branch_id").eq("organization_id",access.organizationId).eq("id",input.resourceId).maybeSingle();
      if (result.error) throw bookCrmDatabaseError(result.error);
      if (!result.data || !access.branchIds.includes(String(result.data.branch_id))) throw new ForbiddenException("你無法操作這項資源");
    }
    return this.rpc("bookcrm_manage",{target_organization_id:access.organizationId,target_kind:input.kind,target_payload:input,target_actor_id:access.actorUserId});
  }

  async requestRevisit(access:BookCrmAccess,customerId:string) {
    if (access.kind==="demo" || (!this.environment.LINE_CHANNEL_ACCESS_TOKEN && !this.environment.RESEND_API_KEY)) throw new ForbiddenException("通知尚未連接");
    return this.rpc("bookcrm_request_revisit",{target_organization_id:access.organizationId,target_customer_id:customerId,target_actor_id:access.actorUserId});
  }

  private async rpc(name: string, args: Record<string, unknown>) {
    const result = await this.database.rpc(name, args);
    if (result.error) throw bookCrmDatabaseError(result.error);
    return result.data;
  }
}
