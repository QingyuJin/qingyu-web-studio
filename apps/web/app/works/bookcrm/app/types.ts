export type BookCrmRole = "customer" | "staff" | "manager" | "admin";
export type AppointmentStatus = "pending" | "confirmed" | "checked_in" | "in_service" | "completed" | "cancelled" | "no_show";
export interface Service { id: string; name: string; description: string; category: string; price: number; duration_minutes: number; buffer_before_minutes: number; buffer_after_minutes: number; online_bookable: boolean; deposit_required: boolean; deposit_value: number; active: boolean }
export interface Staff { id: string; display_name: string; title: string }
export interface Branch { id: string; name: string; code: string; address: string; phone:string; active:boolean }
export interface Customer { id: string; display_name: string; phone: string | null; email: string | null; birthday: string | null; tags: string[]; last_visit_at: string | null; suggested_return_at: string | null }
export interface Appointment { id: string; customer_id: string; staff_id: string; branch_id: string; primary_service_id: string; status: AppointmentStatus; source: string; starts_at: string; ends_at: string; price: number; deposit_amount: number; notes: string | null; completed_at: string | null; created_at: string }
export interface Slot { staff_id: string; staff_name: string; starts_at: string; ends_at: string }
export interface CustomerStats { customer_id: string; bookings: number; completed: number; cancelled: number; no_show: number; points: number; next_appointment_at: string | null }
export interface MembershipPlan { id: string; name: string; level: number; discount_percent: number; points_multiplier: number }
export interface Membership { id: string; customer_id: string; plan_id: string; status: string }
export interface Package { id: string; name: string; price: number }
export interface CustomerPackage { id: string; customer_id: string; package_id: string; status: string; expires_at: string | null }
export interface PackageTransaction { id: string; customer_package_id: string; appointment_id: string | null; quantity_delta: number; transaction_type: string; reason: string; created_at: string }
export interface PointTransaction { id: string; customer_id: string; points_delta: number; reason: string; created_at: string }
export interface CustomerNote { id: string; customer_id: string; body: string; author_name: string; created_at: string }
export interface Schedule { id: string; staff_id: string; branch_id: string; weekday: number; starts_at: string; ends_at: string }
export interface ScheduleException { id: string; staff_id: string | null; branch_id: string; starts_at: string; ends_at: string; reason: string; exception_type: string }
export interface Analytics { revenue: number; collected: number; refunded: number; bookings: number; completed: number; cancelled: number; noShow: number; completionRate: number; cancellationRate: number; noShowRate: number; completedValue: number; averageOrderValue: number; newCustomers: number; returningCustomers: number; repeatVisitRate: number; packageSales: number; staffPerformance: Array<{ display_name: string; completed: number; service_value: number; package_sales:number; repeat_visit_rate:number }>; servicePopularity: Array<{ name: string; bookings: number; completed: number }> }
export interface Service { deposit_type:"fixed"|"percent"; recommended_return_days:number }
export interface CustomerNote { sensitive:boolean }
export interface PackageTransaction { service_id:string }
export interface Appointment { package_redeemed?: boolean }
export interface Snapshot {
  organization: { id: string; name: string };
  kind: "demo" | "authenticated";
  role: BookCrmRole;
  currentCustomerId: string | null;
  currentStaffId: string | null;
  branches: Branch[];
  staff: Staff[];
  services: Service[];
  staffServices: Array<{ staff_id: string; service_id: string }>;
  appointments: Appointment[];
  customers: Customer[];
  appointmentCustomers: Array<Pick<Customer,"id" | "display_name">>;
  customerCount: number;
  customerPage: number;
  memberships: Membership[];
  membershipPlans: MembershipPlan[];
  packages: Package[];
  customerPackages: CustomerPackage[];
  packageTransactions: PackageTransaction[];
  pointsLedger: PointTransaction[];
  customerNotes: CustomerNote[];
  customerStats: CustomerStats[];
  policies: Array<{ branch_id:string; cancellation_copy:string; minimum_notice_minutes:number; maximum_advance_days:number; cancellation_hours:number; reminder_hours:number }>;
  schedules: Schedule[];
  exceptions: ScheduleException[];
  analytics: Analytics | null;
  auditLogs: Array<{ id: string; action: string; created_at: string; target_type: string }>;
  integrations: { line: boolean; email: boolean; onlinePayment: boolean };
  generatedAt: string;
  appointmentPage:number;
  payments:Array<{id:string;appointment_id:string;provider:string;provider_mode:string;amount:number;status:string;transaction_id:string;paid_at:string}>;
  refunds:Array<{id:string;payment_id:string;amount:number;reason:string;status:string;refunded_at:string}>;
  appointmentHistory:Array<{id:string;appointment_id:string;action:string;to_status:AppointmentStatus;actor_type:string;reason:string|null;metadata:Record<string,string>;created_at:string}>;
  resources:Array<{id:string;branch_id:string;name:string;resource_type:string;active:boolean}>;
  serviceResources:Array<{service_id:string;resource_id:string;required:boolean}>;
  staffBranches:Array<{staff_id:string;branch_id:string}>;
  branchHours:Array<{id:string;branch_id:string;weekday:number;starts_at:string;ends_at:string}>;
  notificationJobs:Array<{id:string;customer_id:string;template:string;channel:string;status:string;last_error:string|null;scheduled_for:string;sent_at:string|null}>;
  packageItems:Array<{package_id:string;service_id:string;quantity:number}>;
  noteRevisions:Array<{id:string;note_id:string;body:string;edited_by_name:string;created_at:string}>;
}

export const statusLabels: Record<AppointmentStatus, string> = { pending: "待確認", confirmed: "已預約", checked_in: "已報到", in_service: "服務中", completed: "已完成", cancelled: "已取消", no_show: "未到" };
export const roleLabels: Record<BookCrmRole, string> = { customer: "顧客", staff: "員工", manager: "店長", admin: "老闆" };
export function currency(value: number | string) { return new Intl.NumberFormat("zh-TW", { style: "currency", currency: "TWD", maximumFractionDigits: 0 }).format(Number(value)); }
export function dateTime(value: string) { return new Intl.DateTimeFormat("zh-TW", { month: "numeric", day: "numeric", weekday: "short", hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Taipei" }).format(new Date(value)); }
export function timeOnly(value: string) { return new Intl.DateTimeFormat("zh-TW", { hour: "2-digit", minute: "2-digit", hour12: false, timeZone: "Asia/Taipei" }).format(new Date(value)); }
export function taipeiDate(value = new Date()) { return new Intl.DateTimeFormat("en-CA", { year: "numeric", month: "2-digit", day: "2-digit", timeZone: "Asia/Taipei" }).format(value); }

export async function bookCrmApi<T>(path: string, role: BookCrmRole, live: boolean, init?: RequestInit): Promise<T> {
  const headers = new Headers(init?.headers);
  headers.set("x-bookcrm-role", role);
  if (live) headers.set("x-bookcrm-mode", "live");
  if (init?.body) headers.set("content-type", "application/json");
  const response = await fetch(`/api/bookcrm/${path}`, { ...init, headers, cache: "no-store" });
  if (!response.ok) {
    let message = "這次操作尚未完成，請稍後再試。";
    try {
      const payload = await response.json() as { error?: { code?: string; message?: string } };
      if (payload.error?.code === "VALIDATION_ERROR") message = "請檢查必填欄位與時間格式。";
      else if (payload.error?.message && !/^(?:Internal|HTTP|Request)/.test(payload.error.message)) message = payload.error.message;
    } catch { /* Keep a user-facing fallback for a non-JSON upstream error. */ }
    const error = new Error(message) as Error & { status: number };
    error.status = response.status;
    throw error;
  }
  return response.json() as Promise<T>;
}
