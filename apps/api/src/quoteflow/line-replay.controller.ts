import {
  Body, Controller, ForbiddenException, Get, HttpCode, Post, Req, UseGuards,
  type CanActivate, type ExecutionContext,
} from "@nestjs/common";
import type { Request } from "express";
import { z } from "zod";
import { ZodValuePipe } from "../common/zod-validation.pipe.js";
import { QuoteFlowAccessGuard } from "./quoteflow-access.guard.js";
import { QuoteFlowRepository } from "./quoteflow.repository.js";
import { fixture, replayKey, verifiedEvents } from "./line-replay.js";

type WebhookRequest = Request & { verifiedEvents: ReturnType<typeof verifiedEvents> };

export class SignedLineReplay implements CanActivate {
  canActivate(context: ExecutionContext) {
    const req = context.switchToHttp().getRequest<WebhookRequest>();
    req.verifiedEvents = verifiedEvents(req.body, req.header("x-line-signature"), replayKey(req.header("x-quoteflow-demo-token")));
    return true;
  }
}

const sample = z.object({ sample: z.enum(["A", "B", "redelivery"]) });
const retry = z.strictObject({ eventId: z.string().min(1).max(128) });
const approval = retry.extend({
  review: z.strictObject({ customer: z.string().trim().min(1).max(80), quantity: z.int().min(1).max(100) }),
  simulateFailure: z.boolean().default(false),
});

function salesSandbox(req: Request) {
  const access = req.quoteflowAccess;
  if (access?.kind !== "demo" || access.role !== "sales") throw new ForbiddenException("僅開放業務體驗工作區。");
  return access;
}

@Controller("organizations/:organizationId/quoteflow/line")
export class LineReplayController {
  constructor(private readonly repository: QuoteFlowRepository) {}

  private run(req: Request, operation: string, payload: Record<string, unknown>) {
    const { accountId: actor, organizationId: org } = salesSandbox(req);
    return this.repository.rpc("quoteflow_line", { org, actor, operation, payload });
  }

  @Post("sample")
  @UseGuards(QuoteFlowAccessGuard)
  generate(@Req() req: Request, @Body(new ZodValuePipe(sample)) body: z.infer<typeof sample>) {
    salesSandbox(req);
    return fixture(req.header("x-quoteflow-demo-token")!, body.sample);
  }

  @Post("webhook")
  @HttpCode(200)
  @UseGuards(SignedLineReplay, QuoteFlowAccessGuard)
  receive(@Req() req: WebhookRequest) {
    return this.run(req, "receive", { events: req.verifiedEvents });
  }

  @Get("cases")
  @UseGuards(QuoteFlowAccessGuard)
  inbox(@Req() req: Request) { return this.run(req, "list", {}); }

  @Post("approve")
  @UseGuards(QuoteFlowAccessGuard)
  approve(@Req() req: Request, @Body(new ZodValuePipe(approval)) body: z.infer<typeof approval>) {
    return this.run(req, "approve", body);
  }

  @Post("retry")
  @UseGuards(QuoteFlowAccessGuard)
  resume(@Req() req: Request, @Body(new ZodValuePipe(retry)) body: z.infer<typeof retry>) {
    return this.run(req, "retry", body);
  }
}
