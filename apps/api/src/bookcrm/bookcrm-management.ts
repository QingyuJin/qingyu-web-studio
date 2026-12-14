import { z } from "zod";

const id = z.string().uuid();
const name = z.string().trim().min(1).max(120);
const time = z.string().regex(/^([01][0-9]|2[0-3]):[0-5][0-9]$/);
const money = z.number().min(0).max(10_000_000);
const optionalId = id.optional();
const branchId = id;
const staffId = id;
const serviceId = id;

export const managementInputSchema = z.discriminatedUnion("kind", [
  z.object({kind:z.literal("account_link"),profileType:z.enum(["customer","staff"]),profileId:id,userId:id}).strict(),
  z.object({kind:z.literal("brand"),name}).strict(),
  z.object({kind:z.literal("recommendation"),customerId:id,returnAt:z.iso.datetime({offset:true})}).strict(),
  z.object({ kind:z.literal("branch"), id:optionalId, name, code:z.string().regex(/^[A-Z0-9_-]{2,30}$/), address:z.string().max(300).default(""), phone:z.string().max(30).default(""), active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("staff"), id:optionalId, branchId, name:name.max(80), title:z.string().trim().min(1).max(80), email:z.email().optional(), userId:id.nullable().default(null), active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("service"), id:optionalId, name, description:z.string().max(2000).default(""), category:z.string().max(80).default("服務"), price:money,
    durationMinutes:z.number().int().min(5).max(1440), bufferBeforeMinutes:z.number().int().min(0).max(240).default(0), bufferAfterMinutes:z.number().int().min(0).max(240).default(0),
    onlineBookable:z.boolean().default(true), depositRequired:z.boolean().default(false), depositType:z.enum(["fixed","percent"]).default("fixed"),depositValue:money.default(0),returnDays:z.number().int().min(1).max(730).default(28),active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("capability"), staffId, serviceId, customPrice:money.nullable().default(null),active:z.boolean() }).strict(),
  z.object({ kind:z.literal("resource"), id:optionalId, branchId, name, resourceType:z.enum(["room","bed","equipment","studio","classroom","other"]),active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("resource_requirement"), serviceId,resourceId:id,required:z.boolean() }).strict(),
  z.object({ kind:z.literal("schedule"), id:optionalId,branchId,staffId,weekday:z.number().int().min(0).max(6),startsAt:time,endsAt:time,active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("hours"),branchId,weekday:z.number().int().min(0).max(6),startsAt:time,endsAt:time,open:z.boolean() }).strict(),
  z.object({ kind:z.literal("policy"),branchId,noticeMinutes:z.number().int().min(0).max(43200),advanceDays:z.number().int().min(1).max(730),cancellationHours:z.number().int().min(0).max(720),reminderHours:z.number().int().min(1).max(720),cancellationCopy:z.string().trim().min(1).max(1000) }).strict(),
  z.object({ kind:z.literal("membership_plan"),id:optionalId,name,level:z.number().int().min(0).max(100),discountPercent:z.number().min(0).max(100),pointsMultiplier:z.number().min(0).max(100),active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("package"),name,serviceId,quantity:z.number().int().min(1).max(1000),price:money,validityDays:z.number().int().min(1).max(3650),active:z.boolean().default(true) }).strict(),
  z.object({ kind:z.literal("customer"),customerId:id,name:name.max(100),phone:z.string().regex(/^\+?[0-9 -]{7,20}$/),email:z.union([z.email(),z.literal("")]),birthday:z.iso.date().nullable(),tags:z.array(z.string().trim().min(1).max(30)).max(12),returnAt:z.iso.datetime({offset:true}).nullable() }).strict(),
  z.object({ kind:z.literal("package_adjustment"),customerId:id,customerPackageId:id,serviceId,delta:z.number().int().min(-1000).max(1000).refine((value)=>value!==0),reason:z.string().trim().min(1).max(500) }).strict(),
]).superRefine((value,context)=>{
  if ((value.kind==="schedule" || value.kind==="hours") && value.startsAt>=value.endsAt) context.addIssue({code:"custom",message:"結束時間必須晚於開始時間"});
  if (value.kind==="service" && value.depositType==="percent" && value.depositValue>100) context.addIssue({code:"custom",message:"訂金比例不可超過 100%"});
});
export type ManagementInput = z.infer<typeof managementInputSchema>;

export const quoteQuerySchema = z.object({ customerId:optionalId,serviceId,staffId }).strict();
export type QuoteQuery = z.infer<typeof quoteQuerySchema>;
