import { Body, Controller, Get, Headers, Param, Post, Query, Req, Res, UseGuards } from "@nestjs/common";
import type { Request, Response } from "express";
import { z } from "zod";
import { ZodValuePipe } from "../common/zod-validation.pipe.js";
import { SupabaseAuthGuard } from "../auth/supabase-auth.guard.js";
import { QuoteFlowAccessGuard } from "./quoteflow-access.guard.js";
import { QuoteFlowService } from "./quoteflow.service.js";
import { catalogSchema, customerSchema, deliverySchema, fileSchema, lostSchema, quoteInputSchema, responseSchema, ruleSchema, searchSchema, settingsSchema, versionActionSchema } from "./quoteflow.types.js";

const uuid = new ZodValuePipe(z.string().uuid());
const tokenPipe = new ZodValuePipe(z.string().regex(/^[\w-]{43}$/));
function download(response: Response, file: { buffer: Buffer; filename: string; contentType: string }) {
  response.setHeader("content-type", file.contentType).setHeader("content-disposition", `attachment; filename="document"; filename*=UTF-8''${encodeURIComponent(file.filename)}`).setHeader("cache-control", "private, no-store").setHeader("x-content-type-options", "nosniff").send(file.buffer);
}
@Controller("quoteflow/demo")
export class QuoteFlowDemoController {
  constructor(private readonly service: QuoteFlowService) {}
  @Post("sandboxes") create(@Req() request: Request) { return this.service.repository.createSandbox(this.service.clientIp(request)); }
  @Get("session") session(@Headers("x-quoteflow-demo-token") token?: string) { return this.service.demoSession(token); }
}
@Controller("quoteflow")
@UseGuards(SupabaseAuthGuard)
export class QuoteFlowSessionController {
  constructor(private readonly service: QuoteFlowService) {}
  @Get("session") session(@Req() request: Request, @Query("organization", new ZodValuePipe(z.string().uuid().optional())) org?: string) { return this.service.authenticatedSession(request.auth!.userId, org); }
}
@Controller("quoteflow/public/:token")
export class QuoteFlowPublicController {
  constructor(private readonly service: QuoteFlowService) {}
  @Post("latest") latest(@Param("token", tokenPipe) token: string, @Body(new ZodValuePipe(versionActionSchema)) body: z.infer<typeof versionActionSchema>, @Req() request: Request) {
    return this.service.latest(token, body.version_id, this.service.clientIp(request));
  }
  @Get() get(@Param("token", tokenPipe) token: string, @Req() request: Request) { return this.service.publicQuote(token, "read", this.service.clientIp(request)); }
  @Post("view") view(@Param("token", tokenPipe) token: string, @Req() request: Request) { return this.service.publicQuote(token, "view", this.service.clientIp(request)); }
  @Post("respond") respond(@Param("token", tokenPipe) token: string, @Body(new ZodValuePipe(responseSchema)) input: z.infer<typeof responseSchema>, @Req() request: Request) { return this.service.respond(token, input, this.service.clientIp(request), request.header("user-agent") ?? "", request.requestId); }
  @Get("pdf") async pdf(@Param("token", tokenPipe) token: string, @Req() request: Request, @Res() response: Response) { download(response, await this.service.publicPdf(token, this.service.clientIp(request))); }
  @Get("files/:fileId") async file(@Param("token", tokenPipe) token: string, @Param("fileId", uuid) fileId: string, @Req() request: Request, @Res() response: Response) { download(response, await this.service.publicDownload(token, fileId, this.service.clientIp(request))); }
}
@Controller("organizations/:organizationId/quoteflow")
@UseGuards(QuoteFlowAccessGuard)
export class QuoteFlowController {
  constructor(private readonly service: QuoteFlowService) {}
  @Get("snapshot") snapshot(@Req() request: Request, @Query(new ZodValuePipe(searchSchema)) query: z.infer<typeof searchSchema>) { return this.service.snapshot(request.quoteflowAccess!, query); }
  @Get("quotes/:id") detail(@Req() request: Request, @Param("id", uuid) id: string) { return this.service.detail(request.quoteflowAccess!, id); }
  @Get("customers") customers(@Req() request: Request, @Query("search", new ZodValuePipe(z.string().max(160).default(""))) search: string) { return this.service.searchCustomers(request.quoteflowAccess!, search); }
  @Get("customers/:id") customer(@Req() request: Request, @Param("id", uuid) id: string) { return this.service.customer(request.quoteflowAccess!, id); }
  @Post("customers") saveCustomer(@Req() request: Request, @Body(new ZodValuePipe(customerSchema)) body: z.infer<typeof customerSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "customer", null, body); }
  @Post("preview") preview(@Req() request: Request, @Body(new ZodValuePipe(quoteInputSchema)) body: z.infer<typeof quoteInputSchema>) { return this.service.preview(request.quoteflowAccess!, body); }
  @Post("quotes") create(@Req() request: Request, @Body(new ZodValuePipe(quoteInputSchema)) body: z.infer<typeof quoteInputSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "create", null, body); }
  @Post("quotes/:id/versions") version(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(quoteInputSchema)) body: z.infer<typeof quoteInputSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "version", id, body); }
  @Post("quotes/:id/submit") submit(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(versionActionSchema)) body: z.infer<typeof versionActionSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "submit", id, body); }
  @Post("quotes/:id/approve") approve(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(versionActionSchema)) body: z.infer<typeof versionActionSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "approve", id, body); }
  @Post("quotes/:id/share") share(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(versionActionSchema)) body: z.infer<typeof versionActionSchema>) { return this.service.share(request.quoteflowAccess!, id, body.version_id); }
  @Post("quotes/:id/deliver") deliver(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(deliverySchema)) body: z.infer<typeof deliverySchema>) { return this.service.deliver(request.quoteflowAccess!, id, body); }
  @Post("quotes/:id/lost") lost(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(lostSchema)) body: z.infer<typeof lostSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "lost", id, body); }
  @Post("quotes/:id/project") project(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(versionActionSchema)) body: z.infer<typeof versionActionSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "project", id, body); }
  @Get("quotes/:id/versions/:versionId/pdf") async pdf(@Req() request: Request, @Param("id", uuid) id: string, @Param("versionId", uuid) versionId: string, @Res() response: Response) { download(response, await this.service.pdf(request.quoteflowAccess!, id, versionId)); }
  @Post("quotes/:id/files") upload(@Req() request: Request, @Param("id", uuid) id: string, @Body(new ZodValuePipe(fileSchema)) input: z.infer<typeof fileSchema>) { return this.service.upload(request.quoteflowAccess!, id, input); }
  @Get("quotes/:id/files/:fileId") async file(@Req() request: Request, @Param("id", uuid) id: string, @Param("fileId", uuid) fileId: string, @Res() response: Response) { download(response, await this.service.download(request.quoteflowAccess!, id, fileId)); }
  @Post("catalog") catalog(@Req() request: Request, @Body(new ZodValuePipe(catalogSchema)) input: z.infer<typeof catalogSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "catalog", null, input); }
  @Post("rules") rules(@Req() request: Request, @Body(new ZodValuePipe(ruleSchema)) input: z.infer<typeof ruleSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "rule", null, input); }
  @Post("settings") settings(@Req() request: Request, @Body(new ZodValuePipe(settingsSchema)) input: z.infer<typeof settingsSchema>) { return this.service.repository.mutate(request.quoteflowAccess!, "settings", null, input); }
  @Post("accounts") account(@Req() request: Request, @Body(new ZodValuePipe(z.object({ id: z.string().uuid(), can_view_cost: z.boolean() }))) input: { id: string; can_view_cost: boolean }) { return this.service.repository.mutate(request.quoteflowAccess!, "account", null, input); }
  @Get("analytics") analytics(@Req() request: Request, @Query(new ZodValuePipe(z.object({ start: z.iso.datetime({ offset: true }), end: z.iso.datetime({ offset: true }) }))) query: { start: string; end: string }) { return this.service.analytics(request.quoteflowAccess!, query.start, query.end); }
}
