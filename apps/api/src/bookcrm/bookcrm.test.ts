import { createHmac } from "node:crypto";
import { ForbiddenException,ServiceUnavailableException,UnauthorizedException,type ExecutionContext } from "@nestjs/common";
import type { Request } from "express";
import { afterEach,describe,expect,it,vi } from "vitest";
import { BookCrmService } from "./bookcrm.service.js";
import { BookCrmRepository } from "./bookcrm.repository.js";
import { BookCrmAccessGuard } from "./bookcrm-access.guard.js";
import { LineDeliveryAdapter,ResendDeliveryAdapter } from "./bookcrm-notifications.js";
import type { SupabaseService } from "../supabase/supabase.service.js";
import { parseDemoActor, signDemoActor, verifiedBookCrmClient } from "./bookcrm-proxy.js";
import { bookingInputSchema,exceptionInputSchema,type BookCrmAccess,type BookingInput } from "./bookcrm.types.js";
import { managementInputSchema } from "./bookcrm-management.js";

const org="b0000000-0000-4000-8000-000000000001";
const customer="c0000000-0000-4000-8000-000000000001";
const branch="d0000000-0000-4000-8000-000000000001";
const customerAccess:BookCrmAccess={kind:"demo",organizationId:org,actorUserId:null,role:"customer",customerId:customer,staffId:null,branchIds:[branch]};
const managerAccess:BookCrmAccess={...customerAccess,role:"manager",customerId:null};
const staffAccess:BookCrmAccess={...managerAccess,role:"staff",staffId:"e0000000-0000-4000-8000-000000000001"};
const input:BookingInput={branchId:branch,serviceId:"f0000000-0000-4000-8000-000000000001",staffId:staffAccess.staffId!,startsAt:"2026-09-11T15:00:00+08:00",source:"web",idempotencyKey:"booking-test-key"};

function serviceWith(overrides:Partial<BookCrmRepository>={}) {
  const repository={consumeRateLimit:vi.fn().mockResolvedValue({allowed:true}),getService:vi.fn().mockResolvedValue({active:true,online_bookable:true,deposit_required:false}),createAppointment:vi.fn().mockResolvedValue({appointmentId:"saved"}),...overrides};
  return {repository,service:new BookCrmService(repository as unknown as BookCrmRepository)};
}

describe("BookCRM server authorization",()=>{
  it("binds a demo cookie to one workspace, role and customer", () => {
    const secret = "public-unit-test-only";
    const hash = BookCrmRepository.hashToken("a sandbox control token");
    const token = signDemoActor(hash, "customer", "A", secret);
    expect(parseDemoActor(token, secret)).toEqual({ hash, role: "customer", seat: "A" });
    for (const forged of [
      token.replace(".customer.", ".staff."),
      token.replace(".A.", ".B."),
      token.replace(hash, "a".repeat(64)),
      token + ".extra",
      hash,
    ]) expect(parseDemoActor(forged, secret)).toBeNull();
    expect(parseDemoActor(token, "other secret")).toBeNull();
  });
  it("keeps staff rescheduling on the employee's own calendar", async () => {
    const reschedule = vi.fn().mockResolvedValue({ appointmentId: "saved" });
    const { service } = serviceWith({ reschedule });
    const change = { startsAt: input.startsAt, staffId: input.staffId, reason: "店內改期" };
    expect(() => service.reschedule(staffAccess, "saved", { ...change, staffId: customer })).toThrow(ForbiddenException);
    expect(reschedule).not.toHaveBeenCalled();
    await service.reschedule(staffAccess, "saved", change);
    expect(reschedule).toHaveBeenCalledWith(staffAccess, "saved", change);
  });
  it("books the authenticated customer's own record",async()=>{
    const {service,repository}=serviceWith();
    await service.createAppointment(customerAccess,input);
    expect(repository.createAppointment).toHaveBeenCalledWith(customerAccess,input,customer);
  });
  it("rejects another customer ID before writing",async()=>{
    const {service,repository}=serviceWith();
    await expect(service.createAppointment(customerAccess,{...input,customerId:"c0000000-0000-4000-8000-000000000002"})).rejects.toBeInstanceOf(ForbiddenException);
    expect(repository.createAppointment).not.toHaveBeenCalled();
  });
  it("does not give staff cashier or settings permissions",()=>{
    const {service}=serviceWith();
    expect(()=>service.recordPayment(staffAccess,"appointment",100)).toThrow(ForbiddenException);
    expect(()=>service.adjustPoints(staffAccess,customer,10,"reason")).toThrow(ForbiddenException);
    expect(()=>service.transition(customerAccess,"appointment",{status:"completed"})).toThrow(ForbiddenException);
  });
  it("limits a manager to assigned branches",async()=>{
    const {service}=serviceWith();
    await expect(service.createAppointment(managerAccess,{...input,customerId:customer,branchId:"d0000000-0000-4000-8000-000000000002"})).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("fails closed when the online deposit provider is absent",async()=>{
    const {service,repository}=serviceWith({getService:vi.fn().mockResolvedValue({active:true,online_bookable:true,deposit_required:true})});
    await expect(service.createAppointment(customerAccess,input)).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(repository.createAppointment).not.toHaveBeenCalled();
  });
  it("allows staff-assisted booking for a deposit service without pretending to pay",async()=>{
    const {service,repository}=serviceWith({getService:vi.fn().mockResolvedValue({active:true,online_bookable:false,deposit_required:true})});
    await service.createAppointment(managerAccess,{...input,customerId:customer,source:"phone"});
    expect(repository.createAppointment).toHaveBeenCalledOnce();
  });
  it("rejects inactive services",async()=>{
    const {service,repository}=serviceWith({getService:vi.fn().mockResolvedValue({active:false,online_bookable:true,deposit_required:false})});
    await expect(service.createAppointment(customerAccess,input)).rejects.toThrow();
    expect(repository.createAppointment).not.toHaveBeenCalled();
  });
  it("rate-limits requests before persisting an appointment",async()=>{
    const {service,repository}=serviceWith({consumeRateLimit:vi.fn().mockResolvedValue({allowed:false,retryAfterSeconds:60})});
    await expect(service.createAppointment(customerAccess,input)).rejects.toMatchObject({status:429});
    expect(repository.createAppointment).not.toHaveBeenCalled();
  });
  it("blocks forged role headers for signed-in users",async()=>{
    const resolveAuthenticatedAccess=vi.fn().mockResolvedValue({...customerAccess,kind:"authenticated"});
    const repository={resolveAuthenticatedAccess} as unknown as BookCrmRepository;
    const auth={getUser:vi.fn().mockResolvedValue({id:"real-user"}),getMembershipRole:vi.fn().mockResolvedValue("customer")} as unknown as SupabaseService;
    const headers:Record<string,string>={authorization:"Bearer valid-access-token","x-bookcrm-role":"admin"};
    const request={params:{organizationId:org},header:(key:string)=>headers[key]} as unknown as Request;
    const context={switchToHttp:()=>({getRequest:()=>request})} as unknown as ExecutionContext;
    await new BookCrmAccessGuard(repository,auth).canActivate(context);
    expect(resolveAuthenticatedAccess).toHaveBeenCalledWith("real-user",org,"customer");
    expect(request.bookcrmAccess?.role).toBe("customer");
  });
  it("rejects a sandbox token used for another tenant",async()=>{
    const repository={resolveDemoAccess:vi.fn().mockResolvedValue(customerAccess)} as unknown as BookCrmRepository;
    const headers:Record<string,string>={"x-bookcrm-demo-token":"sandbox","x-bookcrm-role":"admin"};
    const request={params:{organizationId:"b0000000-0000-4000-8000-000000000002"},header:(key:string)=>headers[key]};
    const context={switchToHttp:()=>({getRequest:()=>request})} as unknown as ExecutionContext;
    await expect(new BookCrmAccessGuard(repository,{} as SupabaseService).canActivate(context)).rejects.toBeInstanceOf(ForbiddenException);
  });
  it("rejects an expired sandbox",async()=>{
    const repository={resolveDemoAccess:vi.fn().mockResolvedValue(null)} as unknown as BookCrmRepository;
    const request={params:{organizationId:org},header:(key:string)=>key==="x-bookcrm-demo-token"?"expired":undefined};
    const context={switchToHttp:()=>({getRequest:()=>request})} as unknown as ExecutionContext;
    await expect(new BookCrmAccessGuard(repository,{} as SupabaseService).canActivate(context)).rejects.toBeInstanceOf(UnauthorizedException);
  });
  it("uses one-way sandbox token hashing",()=>{
    expect(BookCrmRepository.hashToken("a secret")).toMatch(/^[a-f0-9]{64}$/);
    expect(BookCrmRepository.hashToken("a secret")).not.toBe(BookCrmRepository.hashToken("another secret"));
  });
});

describe("BookCRM validation and proxy authentication",()=>{
  it("manager cannot link accounts or escalate their role",()=>{
    const {service}=serviceWith();
    expect(()=>service.manage(managerAccess,{kind:"account_link",profileType:"customer",profileId:customer,userId:customer})).toThrow(ForbiddenException);
  });
  it("account assignment has no arbitrary role or tenant fields",()=>{
    expect(managementInputSchema.safeParse({kind:"account_link",profileType:"customer",profileId:customer,userId:customer,role:"admin"}).success).toBe(false);
  });
  it("rejects client-supplied prices and roles",()=>{
    expect(bookingInputSchema.safeParse({...input,price:1,role:"admin"}).success).toBe(false);
  });
  it("requires explicit timezone offsets",()=>{
    expect(bookingInputSchema.safeParse({...input,startsAt:"2026-09-11T15:00:00"}).success).toBe(false);
  });
  it("rejects inverted exceptions",()=>{
    expect(exceptionInputSchema.safeParse({branchId:branch,staffId:input.staffId,startsAt:"2026-09-11T18:00:00+08:00",endsAt:"2026-09-11T10:00:00+08:00",type:"leave",reason:"休假"}).success).toBe(false);
  });
  it("rejects negative service prices and over-100-percent deposits",()=>{
    expect(managementInputSchema.safeParse({kind:"service",name:"服務",price:-1,durationMinutes:60}).success).toBe(false);
    expect(managementInputSchema.safeParse({kind:"service",name:"服務",price:1000,durationMinutes:60,depositType:"percent",depositValue:101}).success).toBe(false);
  });
  it("does not trust arbitrary client fingerprints",()=>{
    const secret="generated-test-only-secret-with-32-characters";
    const clientKey="a".repeat(64);
    const signature=createHmac("sha256",secret).update(clientKey).digest("hex");
    expect(verifiedBookCrmClient(clientKey,signature,secret)).toBe(clientKey);
    expect(()=>verifiedBookCrmClient(clientKey,"b".repeat(64),secret)).toThrow(UnauthorizedException);
    expect(()=>verifiedBookCrmClient(clientKey,signature,undefined)).toThrow(ServiceUnavailableException);
  });
});

describe("notification provider adapters",()=>{
  afterEach(()=>vi.unstubAllGlobals());
  it("does not mark an email sent after an unsuccessful provider response",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("failed",{status:503})));
    await expect(new ResendDeliveryAdapter("key","sender@example.com").send("member@example.com","預約提醒","retry-id")).rejects.toThrow("EMAIL_PROVIDER_503");
  });
  it("requires a provider message identifier",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(Response.json({})));
    await expect(new ResendDeliveryAdapter("key","sender@example.com").send("member@example.com","預約提醒","retry-id")).rejects.toThrow("EMAIL_PROVIDER_INVALID_RESPONSE");
  });
  it("sends the stable idempotency key to Resend",async()=>{
    const fetchMock=vi.fn().mockResolvedValue(Response.json({id:"provider-id"}));
    vi.stubGlobal("fetch",fetchMock);
    await expect(new ResendDeliveryAdapter("key","sender@example.com").send("member@example.com","提醒","retry-id")).resolves.toBe("provider-id");
    expect(fetchMock).toHaveBeenCalledWith("https://api.resend.com/emails",expect.objectContaining({headers:expect.objectContaining({"idempotency-key":"retry-id"})}));
  });
  it("accepts LINE's acknowledged duplicate without sending it again",async()=>{
    vi.stubGlobal("fetch",vi.fn().mockResolvedValue(new Response("",{status:409,headers:{"x-line-accepted-request-id":"accepted-id"}})));
    await expect(new LineDeliveryAdapter("key").send("line-member","提醒","retry-id")).resolves.toBe("accepted-id");
  });
});
