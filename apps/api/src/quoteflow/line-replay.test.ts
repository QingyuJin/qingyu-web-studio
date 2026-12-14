import { createHmac } from "node:crypto";
import { BadRequestException, UnauthorizedException } from "@nestjs/common";
import { describe, expect, it } from "vitest";
import { fixture, replayKey, verifiedEvents } from "./line-replay.js";

const token = "d".repeat(43);
const secret = replayKey(token);
const sign = (raw: string) => createHmac("sha256", secret).update(raw).digest("base64");

describe("LINE raw body replay contract", () => {
  it("accepts a signed empty verification request", () => {
    const raw = '{"destination":"U-demo","events":[]}';
    expect(verifiedEvents(Buffer.from(raw), sign(raw), secret)).toEqual([]);
  });

  it("rejects an absent/wrong signature and modified or parsed data before processing", () => {
    const { raw, signature } = fixture(token, "A");
    for (const bad of [undefined, "x", signature.replace(/^./, "!")])
      expect(() => verifiedEvents(Buffer.from(raw), bad, secret)).toThrow(UnauthorizedException);
    for (const bad of [JSON.parse(raw), Buffer.from(raw + "\n"), Buffer.from(JSON.stringify(JSON.parse(raw)))])
      expect(() => verifiedEvents(bad, signature, secret)).toThrow(UnauthorizedException);
    expect(() => verifiedEvents(Buffer.from(raw), signature, replayKey("e".repeat(43)))).toThrow(UnauthorizedException);
    expect(() => replayKey()).toThrow(UnauthorizedException);
    expect(() => verifiedEvents(Buffer.from("{"), "wrong", secret)).toThrow(UnauthorizedException);
    expect(() => verifiedEvents(Buffer.from("{"), sign("{"), secret)).toThrow(BadRequestException);
  });

  it("extracts only the message and event ID from signed batches and ignores non-text events", () => {
    const raw = JSON.stringify({ events: [
      { type: "follow", webhookEventId: "one" },
      { type: "message", webhookEventId: "two", message: { type: "image" } },
      { type: "message", webhookEventId: "three", message: { type: "text", text: "你好\n🫖" }, replyToken: "demo" },
    ] }, null, 2);
    expect(verifiedEvents(Buffer.from(raw), sign(raw), secret)).toEqual([{ eventId: "three", message: "你好\n🫖" }]);
  });

  it("rejects the entire batch when a text message has no webhookEventId", () => {
    const raw = JSON.stringify({ events: [{ type: "message", message: { type: "text", text: "demo" } }] });
    expect(() => verifiedEvents(Buffer.from(raw), sign(raw), secret)).toThrow(BadRequestException);
  });
});
