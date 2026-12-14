import { createHmac, timingSafeEqual } from "node:crypto";
import { isIP } from "node:net";
import type { Request } from "express";

export function quoteClientIp(request: Pick<Request, "header" | "ip">, secret?: string, vercel = process.env.VERCEL === "1", now = Date.now()) {
  const ip = request.header("x-quoteflow-client-ip") ?? "";
  const timestamp = request.header("x-quoteflow-timestamp") ?? "";
  const signature = request.header("x-quoteflow-signature") ?? "";
  if (secret && isIP(ip) && /^\d{13}$/.test(timestamp) && Math.abs(now - Number(timestamp)) < 60000 && /^[a-f0-9]{64}$/.test(signature)) {
    const expected = createHmac("sha256", secret).update(`${timestamp}:${ip}`).digest();
    if (timingSafeEqual(expected, Buffer.from(signature, "hex"))) return ip;
  }
  // Vercel overwrites this header at its edge. Never trust forwarded IPs when
  // running on an arbitrary local/reverse-proxy server.
  const edgeIp = request.header("x-vercel-forwarded-for") ?? "";
  return vercel && isIP(edgeIp) ? edgeIp : request.ip ?? "unknown";
}
