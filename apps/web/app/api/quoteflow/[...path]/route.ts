import { NextResponse, type NextRequest } from "next/server";
import { getWebEnvironment } from "@/lib/env";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { isAllowedFlowOrderOrigin } from "@/lib/floworder-origin";
import { createHmac } from "node:crypto";
import { isIP } from "node:net";

const tokenCookie = "quoteflow_demo_token";
const allowed = /^(?:quoteflow\/(?:demo\/(?:sandboxes|session)|session|public\/[A-Za-z0-9_-]{43}(?:\/(?:view|latest|respond|pdf|files\/[0-9a-f-]{36}))?)|organizations\/[0-9a-f-]{36}\/quoteflow(?:\/[a-z0-9-]+)*)$/;
async function proxy(request: NextRequest, path: string[]) {
  const route = path.join("/");
  if (!allowed.test(route)) return NextResponse.json({ error: { message: "找不到這個操作。" } }, { status: 404 });
  if (request.method !== "GET" && (request.headers.get("sec-fetch-site") === "cross-site" || !isAllowedFlowOrderOrigin(request.headers.get("origin"), request.nextUrl.origin, "https://www.qingyuweb.com"))) return NextResponse.json({ error: { message: "請從原本的頁面重新操作。" } }, { status: 403 });
  const headers = new Headers({ "content-type": "application/json", accept: request.headers.get("accept") ?? "application/json" });
  const ip = process.env.VERCEL === "1" ? request.headers.get("x-vercel-forwarded-for") ?? "" : "127.0.0.1";
  if (process.env.QUOTEFLOW_PROXY_SECRET && isIP(ip)) {
    const timestamp = String(Date.now());
    headers.set("x-quoteflow-client-ip", ip);
    headers.set("x-quoteflow-timestamp", timestamp);
    headers.set("x-quoteflow-signature", createHmac("sha256", process.env.QUOTEFLOW_PROXY_SECRET).update(`${timestamp}:${ip}`).digest("hex"));
  }
  const role = request.headers.get("x-quoteflow-role");
  if (route.endsWith("/line/webhook")) {
    const signature = request.headers.get("x-line-signature");
    if (signature) headers.set("x-line-signature", signature);
  }
  if (role && ["sales", "manager", "admin"].includes(role)) headers.set("x-quoteflow-role", role);
  const demo = request.cookies.get(tokenCookie)?.value;
  if (demo && route !== "quoteflow/session" && request.headers.get("x-quoteflow-mode") !== "authenticated") headers.set("x-quoteflow-demo-token", demo);
  else if (!route.includes("/public/") && !route.includes("/demo/")) {
    const supabase = await createServerSupabaseClient();
    const { data } = await supabase.auth.getSession();
    if (data.session?.access_token) headers.set("authorization", `Bearer ${data.session.access_token}`);
  }
  const body = request.method === "GET" ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > 3_000_000) return NextResponse.json({ error: { message: "內容太大，附件請小於 2 MB。" } }, { status: 413 });
  const env = getWebEnvironment();
  const url = new URL(path.map(encodeURIComponent).join("/"), `${env.NEXT_PUBLIC_API_URL.replace(/\/$/, "")}/`);
  url.search = request.nextUrl.search;
  let upstream: Response;
  try { upstream = await fetch(url, { method: request.method, headers, ...(body ? { body } : {}), cache: "no-store", signal: AbortSignal.timeout(55000) }); }
  catch { return NextResponse.json({ error: { message: "暫時無法連線，資料不會遺失，請稍後重試。" } }, { status: 503 }); }
  const responseHeaders = new Headers({ "cache-control": "private, no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "no-referrer" });
  for (const key of ["content-type", "content-disposition", "x-request-id"]) { const value = upstream.headers.get(key); if (value) responseHeaders.set(key, value); }
  if (route === "quoteflow/demo/sandboxes" && upstream.ok) {
    const payload = await upstream.json() as Record<string, unknown>;
    const token = String(payload.token); delete payload.token;
    const response = NextResponse.json(payload, { status: upstream.status, headers: responseHeaders });
    response.cookies.set(tokenCookie, token, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", expires: new Date(String(payload.expires_at)) });
    response.cookies.delete("quoteflow_last_quote");
    return response;
  }
  if (route === "quoteflow/demo/session" && upstream.ok) {
    return NextResponse.json({ ...await upstream.json(), last_quote_url: request.cookies.get("quoteflow_last_quote")?.value ?? null }, { headers: responseHeaders });
  }
  if (route.endsWith("/share") && upstream.ok) {
    const payload = await upstream.json() as { url: string };
    const response = NextResponse.json(payload, { status: upstream.status, headers: responseHeaders });
    if (demo) response.cookies.set("quoteflow_last_quote", payload.url, { httpOnly: true, secure: process.env.NODE_ENV === "production", sameSite: "lax", path: "/", maxAge: 86400 });
    return response;
  }
  return new NextResponse(await upstream.arrayBuffer(), { status: upstream.status, headers: responseHeaders });
}
type Context = { params: Promise<{ path: string[] }> };
export async function GET(request: NextRequest, context: Context) { return proxy(request, (await context.params).path); }
export async function POST(request: NextRequest, context: Context) { return proxy(request, (await context.params).path); }
