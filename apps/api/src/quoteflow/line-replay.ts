import { createHmac, timingSafeEqual } from "node:crypto";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import type { NestExpressApplication } from "@nestjs/platform-express";
import { z } from "zod";

export function useLineRawBody(app: NestExpressApplication) {
  // Register before the JSON parser. Reject compressed and already deserialized bodies.
  app.useBodyParser("raw", {
    type: (req) => /\/quoteflow\/line\/webhook\/?(?:\?|$)/.test(req.url ?? ""),
    inflate: false, limit: "64kb",
  });
}

export function replayKey(token?: string) {
  if (!token || !/^[\w-]{43}$/.test(token)) throw new UnauthorizedException("需要體驗工作區。");
  return createHmac("sha256", token).update("quoteflow-line-replay-v1").digest();
}

export function fixture(token: string, sample: "A" | "B" | "redelivery") {
  const id = sample === "B" ? "01KCDQQBKE7HQ604C674DV0H2B" : "01KCDQQBKE7HQ604C674DV0H2A";
  const raw = JSON.stringify({
    destination: "U-demo",
    events: [{
      type: "message", webhookEventId: id, timestamp: 1797206400000,
      deliveryContext: { isRedelivery: sample === "redelivery" },
      message: { type: "text", id: sample === "B" ? "102" : "101", text: "浴室想重新做防水，可以先估價嗎？" },
    }],
  }, null, 2);
  return { raw, signature: createHmac("sha256", replayKey(token)).update(raw).digest("base64") };
}

const schema = z.object({
  events: z.array(z.object({
    type: z.string(), webhookEventId: z.string().min(1).max(128),
    message: z.object({ type: z.string(), text: z.string().optional() }).optional(),
  })).max(100),
});

export function verifiedEvents(raw: unknown, signature: string | undefined, secret: Buffer) {
  if (!Buffer.isBuffer(raw) || !signature || !secret.length)
    throw new UnauthorizedException("缺少原始請求或簽章。");
  const expected = Buffer.from(createHmac("sha256", secret).update(raw).digest("base64"));
  const received = Buffer.from(signature);
  if (expected.length !== received.length || !timingSafeEqual(expected, received))
    throw new UnauthorizedException("LINE 簽章無效。");
  try {
    const { events } = schema.parse(JSON.parse(new TextDecoder("utf-8", { fatal: true }).decode(raw)));
    return events.flatMap(({ type, message, webhookEventId }) =>
      type === "message" && message?.type === "text"
        ? [{ eventId: webhookEventId, message: z.string().trim().min(1).max(5000).parse(message.text) }]
        : []);
  } catch {
    throw new BadRequestException("事件格式無效。");
  }
}
