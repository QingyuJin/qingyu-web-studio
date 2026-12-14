import "reflect-metadata";
import { useLineRawBody } from "../dist/quoteflow/line-replay.js";
import { NestFactory } from "@nestjs/core";
import type { NestExpressApplication } from "@nestjs/platform-express";
import type { ApiEnvironment } from "@qingyu/config/api";
import type { Request, Response } from "express";
import { AppModule } from "../dist/app.module.js";
import { HttpExceptionFilter } from "../dist/common/http-exception.filter.js";
import { StructuredLogger } from "../dist/common/structured-logger.service.js";
import { API_ENVIRONMENT } from "../dist/environment.js";

type ExpressApplication = (request: Request, response: Response) => void;

let serverPromise: Promise<ExpressApplication> | undefined;

async function createServer(): Promise<ExpressApplication> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, { bufferLogs: true });
  useLineRawBody(app);
  app.useBodyParser("json", { limit: "3mb" });
  const logger = app.get(StructuredLogger);
  const environment = app.get<ApiEnvironment>(API_ENVIRONMENT);
  app.useLogger(logger);
  app.useGlobalFilters(new HttpExceptionFilter(logger));
  app.enableCors({ origin: environment.WEB_ORIGIN, credentials: true });
  await app.init();
  return app.getHttpAdapter().getInstance() as ExpressApplication;
}

export default async function handler(request: Request, response: Response): Promise<void> {
  serverPromise ??= createServer();
  const server = await serverPromise;
  server(request, response);
}
