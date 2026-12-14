import { z } from "zod";

export const bookCrmRoleSchema = z.enum(["customer", "staff", "manager", "admin"]);
export type BookCrmRole = z.infer<typeof bookCrmRoleSchema>;

export interface BookCrmAccess {
  kind: "authenticated" | "demo";
  organizationId: string;
  actorUserId: string | null;
  role: BookCrmRole;
  customerId: string | null;
  staffId: string | null;
  branchIds: string[];
}

export interface AppointmentRecord {
  id: string;
  organization_id: string;
  customer_id: string;
  staff_id: string;
  branch_id: string;
  primary_service_id: string;
  starts_at: string;
  ends_at: string;
  status: "pending" | "confirmed" | "checked_in" | "in_service" | "completed" | "cancelled" | "no_show";
  price: number;
  deposit_amount: number;
}

export const bookingInputSchema = z.object({
  branchId: z.string().uuid(),
  serviceId: z.string().uuid(),
  staffId: z.string().uuid(),
  customerId: z.string().uuid().optional(),
  startsAt: z.iso.datetime({ offset: true }),
  source: z.enum(["web", "line", "staff", "phone", "walk_in"]).default("web"),
  notes: z.string().trim().max(2000).optional(),
  idempotencyKey: z.string().min(8).max(200),
}).strict();
export type BookingInput = z.infer<typeof bookingInputSchema>;

export const transitionInputSchema = z.object({
  status: z.enum(["confirmed", "checked_in", "in_service", "completed", "no_show"]),
  note: z.string().trim().max(2000).optional(),
}).strict();
export type TransitionInput = z.infer<typeof transitionInputSchema>;

export const rescheduleInputSchema = z.object({
  startsAt: z.iso.datetime({ offset: true }),
  staffId: z.string().uuid(),
  reason: z.string().trim().min(1).max(500),
}).strict();
export type RescheduleInput = z.infer<typeof rescheduleInputSchema>;

export const cancellationInputSchema = z.object({ reason: z.string().trim().min(1).max(500) }).strict();
export const noteInputSchema = z.object({
  body: z.string().trim().min(1).max(4000),
  sensitive: z.boolean().default(false),
  noteId: z.string().uuid().optional(),
}).strict();
export type NoteInput = z.infer<typeof noteInputSchema>;

export const paymentInputSchema = z.object({ amount: z.number().positive().max(10_000_000) }).strict();
export const refundInputSchema = z.object({
  amount: z.number().positive().max(10_000_000),
  reason: z.string().trim().min(1).max(500),
}).strict();

export const customerInputSchema = z.object({
  displayName: z.string().trim().min(1).max(100),
  phone: z.string().trim().regex(/^\+?[0-9 -]{7,20}$/),
  email: z.email().max(320).optional(),
  tags: z.array(z.string().trim().min(1).max(30)).max(12).default([]),
}).strict();
export type CustomerInput = z.infer<typeof customerInputSchema>;

export const exceptionInputSchema = z.object({
  branchId: z.string().uuid(),
  staffId: z.string().uuid().nullable(),
  startsAt: z.iso.datetime({ offset: true }),
  endsAt: z.iso.datetime({ offset: true }),
  type: z.enum(["leave", "break", "closure", "overtime", "special_shift"]),
  reason: z.string().trim().min(1).max(300),
}).strict().refine((value) => Date.parse(value.endsAt) > Date.parse(value.startsAt), "結束時間必須晚於開始時間");
export type ExceptionInput = z.infer<typeof exceptionInputSchema>;

export const serviceInputSchema = z.object({
  name: z.string().trim().min(1).max(120),
  description: z.string().trim().max(2000),
  price: z.number().min(0).max(10_000_000),
  durationMinutes: z.number().int().min(5).max(1440),
  bufferBeforeMinutes: z.number().int().min(0).max(240),
  bufferAfterMinutes: z.number().int().min(0).max(240),
  onlineBookable: z.boolean(),
  active: z.boolean(),
}).strict();
export type ServiceInput = z.infer<typeof serviceInputSchema>;

export const availabilityQuerySchema = z.object({
  branchId: z.string().uuid(),
  serviceId: z.string().uuid(),
  date: z.iso.date(),
  staffId: z.string().uuid().optional(),
  walkIn: z.enum(["true","false"]).optional(),
});
export type AvailabilityQuery = z.infer<typeof availabilityQuerySchema>;

export const snapshotQuerySchema = z.object({
  due: z.enum(["true","false"]).optional(),
  search: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(0).max(10000).default(0),
  from: z.iso.date().optional(),
  to: z.iso.date().optional(),
  appointmentSearch: z.string().trim().max(100).optional(),
  appointmentPage: z.coerce.number().int().min(0).max(10000).default(0),
});
export type SnapshotQuery = z.infer<typeof snapshotQuerySchema>;
