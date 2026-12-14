import { Body, Controller, Get, Headers, Inject, Param, Patch, Post, Query, Req, UseGuards } from "@nestjs/common";
import type { ApiEnvironment } from "@qingyu/config/api";
import { API_ENVIRONMENT } from "../environment.js";
import { verifiedBookCrmClient } from "./bookcrm-proxy.js";
import { ApiTags } from "@nestjs/swagger";
import type { Request } from "express";
import { z } from "zod";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard.js";
import { ZodValuePipe } from "../common/zod-validation.pipe.js";
import { BookCrmAccessGuard } from "./bookcrm-access.guard.js";
import { BookCrmService } from "./bookcrm.service.js";
import { managementInputSchema,quoteQuerySchema,type ManagementInput,type QuoteQuery } from "./bookcrm-management.js";
import {
  availabilityQuerySchema, bookingInputSchema, cancellationInputSchema, customerInputSchema, bookCrmRoleSchema, type BookCrmRole,
  exceptionInputSchema, noteInputSchema, paymentInputSchema, refundInputSchema, rescheduleInputSchema,
  serviceInputSchema, snapshotQuerySchema, transitionInputSchema,
  type AvailabilityQuery, type BookingInput, type CustomerInput, type ExceptionInput, type NoteInput,
  type RescheduleInput, type ServiceInput, type SnapshotQuery, type TransitionInput,
} from "./bookcrm.types.js";

const uuidPipe = new ZodValuePipe(z.string().uuid());

@ApiTags("bookcrm-demo")
@Controller("bookcrm/demo")
export class BookCrmDemoController {
  constructor(private readonly service: BookCrmService,@Inject(API_ENVIRONMENT) private readonly environment:ApiEnvironment) {}

  @Post("sandboxes")
  createSandbox(@Req() request: Request) {
    return this.service.createDemoSandbox(verifiedBookCrmClient(request.header("x-bookcrm-client-key"),request.header("x-bookcrm-proxy-signature"),this.environment.BOOKCRM_PROXY_SECRET));
  }

  @Get("session")
  session(@Headers("x-bookcrm-demo-token") token: string | undefined) { return this.service.getDemoSession(token); }

  @Post("perspective")
  perspective(
    @Headers("x-bookcrm-demo-control") control: string | undefined,
    @Body(new ZodValuePipe(z.object({ role: bookCrmRoleSchema, seat: z.enum(["A", "B"]).default("A") }).strict()))
    input: { role: BookCrmRole; seat: "A" | "B" },
  ) {
    return this.service.switchDemoActor(control, input.role, input.seat);
  }
}

@ApiTags("bookcrm")
@UseGuards(SupabaseAuthGuard)
@Controller("bookcrm")
export class BookCrmSessionController {
  constructor(private readonly service: BookCrmService) {}

  @Get("session")
  session(@Req() request: Request, @Query("organization", new ZodValuePipe(z.string().uuid().optional())) organizationId?: string) {
    if (!request.auth) throw new Error("Authentication guard invariant failed");
    return this.service.getAuthenticatedSession(request.auth.userId, organizationId);
  }
}

@ApiTags("bookcrm")
@UseGuards(BookCrmAccessGuard)
@Controller("organizations/:organizationId/bookcrm")
export class BookCrmController {
  constructor(private readonly service: BookCrmService) {}

  @Get("snapshot")
  snapshot(@Req() request: Request, @Query(new ZodValuePipe(snapshotQuerySchema)) query: SnapshotQuery) {
    return this.service.getSnapshot(this.access(request), query);
  }

  @Get("availability")
  availability(@Req() request: Request, @Query(new ZodValuePipe(availabilityQuerySchema)) query: AvailabilityQuery) {
    return this.service.getAvailability(this.access(request), query);
  }

  @Post("appointments")
  createAppointment(@Req() request: Request, @Body(new ZodValuePipe(bookingInputSchema)) input: BookingInput) {
    return this.service.createAppointment(this.access(request), input);
  }

  @Get("quote")
  quote(@Req() request:Request,@Query(new ZodValuePipe(quoteQuerySchema)) input:QuoteQuery) {
    return this.service.quote(this.access(request),input);
  }

  @Post("configuration")
  manage(@Req() request:Request,@Body(new ZodValuePipe(managementInputSchema)) input:ManagementInput) {
    return this.service.manage(this.access(request),input);
  }

  @Post("customers/:id/revisit")
  requestRevisit(@Req() request:Request,@Param("id",uuidPipe) id:string) {
    return this.service.requestRevisit(this.access(request),id);
  }

  @Post("appointments/:id/status")
  transition(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(transitionInputSchema)) input: TransitionInput) {
    return this.service.transition(this.access(request), id, input);
  }

  @Patch("appointments/:id")
  reschedule(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(rescheduleInputSchema)) input: RescheduleInput) {
    return this.service.reschedule(this.access(request), id, input);
  }

  @Post("appointments/:id/cancel")
  cancel(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(cancellationInputSchema)) input: { reason: string }) {
    return this.service.cancel(this.access(request), id, input.reason);
  }

  @Post("customers/:id/notes")
  saveNote(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(noteInputSchema)) input: NoteInput) {
    return this.service.saveNote(this.access(request), id, input);
  }

  @Post("appointments/:id/payments")
  recordPayment(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(paymentInputSchema)) input: { amount: number }) {
    return this.service.recordPayment(this.access(request), id, input.amount);
  }

  @Post("payments/:id/refunds")
  refundPayment(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(refundInputSchema)) input: { amount: number; reason: string }) {
    return this.service.refundPayment(this.access(request), id, input.amount, input.reason);
  }

  @Post("customers")
  createCustomer(@Req() request: Request, @Body(new ZodValuePipe(customerInputSchema)) input: CustomerInput) {
    return this.service.createCustomer(this.access(request), input);
  }

  @Post("customers/:id/membership")
  assignMembership(@Req() request: Request,@Param("id",uuidPipe) id:string,@Body(new ZodValuePipe(z.object({ planId:z.string().uuid() }).strict())) input:{ planId:string }) {
    return this.service.assignMembership(this.access(request),id,input.planId);
  }

  @Post("customers/:id/packages")
  sellPackage(@Req() request: Request,@Param("id",uuidPipe) id:string,@Body(new ZodValuePipe(z.object({ packageId:z.string().uuid() }).strict())) input:{ packageId:string }) {
    return this.service.sellPackage(this.access(request),id,input.packageId);
  }

  @Post("customers/:id/points")
  adjustPoints(@Req() request: Request,@Param("id",uuidPipe) id:string,@Body(new ZodValuePipe(z.object({ delta:z.number().int().min(-1000000).max(1000000).refine((value)=>value!==0), reason:z.string().trim().min(1).max(500) }).strict())) input:{ delta:number; reason:string }) {
    return this.service.adjustPoints(this.access(request),id,input.delta,input.reason);
  }

  @Post("exceptions")
  createException(@Req() request: Request, @Body(new ZodValuePipe(exceptionInputSchema)) input: ExceptionInput) {
    return this.service.createException(this.access(request), input);
  }

  @Patch("services/:id")
  updateService(@Req() request: Request, @Param("id", uuidPipe) id: string, @Body(new ZodValuePipe(serviceInputSchema)) input: ServiceInput) {
    return this.service.updateService(this.access(request), id, input);
  }

  private access(request: Request) {
    if (!request.bookcrmAccess) throw new Error("BookCRM access guard invariant failed");
    return request.bookcrmAccess;
  }
}
