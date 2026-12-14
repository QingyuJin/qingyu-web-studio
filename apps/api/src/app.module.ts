import { MiddlewareConsumer, Module, type NestModule, RequestMethod } from "@nestjs/common";
import { APP_PIPE } from "@nestjs/core";
import { SupabaseAuthGuard } from "./auth/supabase-auth.guard.js";
import { RequestIdMiddleware } from "./common/request-id.middleware.js";
import { StructuredLogger } from "./common/structured-logger.service.js";
import { ZodValidationPipe } from "./common/zod-validation.pipe.js";
import { apiEnvironmentProvider } from "./environment.js";
import { HealthController } from "./health/health.controller.js";
import { HealthService } from "./health/health.service.js";
import { InvitationsController } from "./invitations/invitations.controller.js";
import { InvitationsService } from "./invitations/invitations.service.js";
import { FlowOrderAccessGuard } from "./floworder/floworder-access.guard.js";
import { FlowOrderController, FlowOrderDemoController, FlowOrderSessionController } from "./floworder/floworder.controller.js";
import { FlowOrderRepository } from "./floworder/floworder.repository.js";
import { FlowOrderService } from "./floworder/floworder.service.js";
import { RuleBasedOrderParser } from "./floworder/rule-order-parser.js";
import { ORDER_PARSER } from "./floworder/order-parser.js";
import { SupabaseService } from "./supabase/supabase.service.js";
import { BookCrmAccessGuard } from "./bookcrm/bookcrm-access.guard.js";
import { BookCrmController, BookCrmDemoController, BookCrmSessionController } from "./bookcrm/bookcrm.controller.js";
import { BookCrmRepository } from "./bookcrm/bookcrm.repository.js";
import { BookCrmService } from "./bookcrm/bookcrm.service.js";
import { BookCrmJobsController, BookCrmNotifications } from "./bookcrm/bookcrm-notifications.js";

import { QuoteFlowAccessGuard } from "./quoteflow/quoteflow-access.guard.js";
import { LineReplayController } from "./quoteflow/line-replay.controller.js";
import { QuoteFlowRepository } from "./quoteflow/quoteflow.repository.js";
import { QuoteFlowService } from "./quoteflow/quoteflow.service.js";
import { QuoteFlowController, QuoteFlowDemoController, QuoteFlowPublicController, QuoteFlowSessionController } from "./quoteflow/quoteflow.controller.js";

@Module({
  controllers: [LineReplayController, QuoteFlowController, QuoteFlowDemoController, QuoteFlowPublicController, QuoteFlowSessionController, HealthController, InvitationsController, FlowOrderDemoController, FlowOrderSessionController, FlowOrderController, BookCrmDemoController, BookCrmSessionController, BookCrmController, BookCrmJobsController],
  providers: [
    apiEnvironmentProvider,
    StructuredLogger,
    RequestIdMiddleware,
    SupabaseService,
    SupabaseAuthGuard,
    BookCrmRepository,
    BookCrmAccessGuard,
    BookCrmService,
    BookCrmNotifications,
    QuoteFlowRepository,
    QuoteFlowAccessGuard,
    QuoteFlowService,
    HealthService,
    InvitationsService,
    FlowOrderRepository,
    FlowOrderAccessGuard,
    FlowOrderService,
    RuleBasedOrderParser,
    { provide: ORDER_PARSER, useExisting: RuleBasedOrderParser },
    { provide: APP_PIPE, useClass: ZodValidationPipe },
  ],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes({ path: "*", method: RequestMethod.ALL });
  }
}
