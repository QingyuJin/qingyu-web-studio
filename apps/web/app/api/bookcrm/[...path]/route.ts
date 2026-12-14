import { NextResponse, type NextRequest } from "next/server";
import { z } from "zod";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { createHash,createHmac } from "node:crypto";
import { isBookCrmOriginAllowed,isBookCrmRouteAllowed } from "@/lib/bookcrm-security";

const tokenCookie = "bookcrm_demo_token";
const controlCookie = "bookcrm_demo_control";
const perspectiveRoute = "bookcrm/demo/perspective";
const roleSchema = z.enum(["customer", "staff", "manager", "admin"]);

function sameOrigin(request: NextRequest): boolean {
  return isBookCrmOriginAllowed(request.headers.get("origin"),request.nextUrl.origin,request.headers.get("sec-fetch-site"));
}

async function proxyRequest(request: NextRequest, path: string[]) {
  const route = path.join("/");
  if (!isBookCrmRouteAllowed(route)) return NextResponse.json({ error: { code: "BOOKCRM_ROUTE_DENIED", message: "找不到這個操作。" } }, { status: 404 });
  if (!["GET", "HEAD"].includes(request.method) && !sameOrigin(request)) {
    return NextResponse.json({ error: { code: "CSRF_ORIGIN_DENIED", message: "請從原本的頁面重新操作。" } }, { status: 403 });
  }
  if (Number(request.headers.get("content-length") ?? 0) > 32_768) {
    return NextResponse.json({ error: { code: "BOOKCRM_PAYLOAD_TOO_LARGE", message: "內容太長，請縮短後重試。" } }, { status: 413 });
  }
  const apiUrl = z.url().safeParse(process.env.BOOKCRM_API_URL ?? process.env.NEXT_PUBLIC_API_URL);
  if (!apiUrl.success) return NextResponse.json({ error: { code:"BOOKCRM_API_UNAVAILABLE",message:"服務尚未連接，請稍後再試。" } },{ status:503 });
  const upstreamUrl = new URL(path.map(encodeURIComponent).join("/"), `${apiUrl.data.replace(/\/$/, "")}/`);
  upstreamUrl.search = request.nextUrl.search;
  const headers = new Headers({ accept: "application/json" });
  if(route==="bookcrm/demo/sandboxes" && process.env.BOOKCRM_PROXY_SECRET) {
    const address=request.headers.get("x-real-ip")??request.headers.get("x-forwarded-for")?.split(",")[0]?.trim()??"local";
    const clientKey=createHash("sha256").update(address).digest("hex");
    headers.set("x-bookcrm-client-key",clientKey);
    headers.set("x-bookcrm-proxy-signature",createHmac("sha256",process.env.BOOKCRM_PROXY_SECRET).update(clientKey).digest("hex"));
  }
  if (request.headers.has("content-type")) headers.set("content-type", request.headers.get("content-type") ?? "application/json");
  const role = roleSchema.safeParse(request.headers.get("x-bookcrm-role") ?? "customer");
  if (role.success) headers.set("x-bookcrm-role", role.data);
  const demoToken = request.cookies.get(tokenCookie)?.value;
  if (route === perspectiveRoute) {
    const control = request.cookies.get(controlCookie)?.value;
    if (!control) return NextResponse.json({ error: { code: "BOOKCRM_CONTROL_REQUIRED", message: "僅體驗主持人可以切換角色。" } }, { status: 403 });
    headers.set("x-bookcrm-demo-control", control);
  }
  if (demoToken && route !== "bookcrm/session") headers.set("x-bookcrm-demo-token", demoToken);
  if (!demoToken || route === "bookcrm/session" || request.headers.get("x-bookcrm-mode") === "live") {
    headers.delete("x-bookcrm-demo-token");
    try {
      const supabase = await createServerSupabaseClient();
      const { data } = await supabase.auth.getSession();
      if (data.session?.access_token) headers.set("authorization", `Bearer ${data.session.access_token}`);
    } catch { /* The API remains the authentication authority. */ }
  }
  const body = request.method === "GET" ? undefined : await request.arrayBuffer();
  if (body && body.byteLength > 32_768) return NextResponse.json({ error: { code: "BOOKCRM_PAYLOAD_TOO_LARGE", message: "內容太長。" } }, { status: 413 });
  let upstream: Response;
  try {
    upstream = await fetch(upstreamUrl, {
      method: request.method, headers, ...(body ? { body } : {}),
      cache: "no-store", signal: AbortSignal.timeout(45_000),
    });
  } catch {
    return NextResponse.json({ error: { code: "BOOKCRM_API_UNAVAILABLE", message: "服務暫時無法連線，這次操作尚未完成。" } }, { status: 503 });
  }
  const responseHeaders = new Headers({ "cache-control": "private, no-store", "content-type": "application/json", "x-robots-tag": "noindex, nofollow" });
  if ((route === "bookcrm/demo/sandboxes" || route === perspectiveRoute) && upstream.ok) {
    const payload = await upstream.json() as Record<string, unknown>;
    const token = String(payload.token ?? "");
    const control = String(payload.control ?? "");
    delete payload.control;
    delete payload.token;
    const response = NextResponse.json(payload, { status: upstream.status, headers: responseHeaders });
    response.cookies.set(tokenCookie, token, {
      httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/api/bookcrm",
      expires: new Date(String(payload.expiresAt)),
    });
    if (control) response.cookies.set(controlCookie, control, {
      httpOnly: true, sameSite: "strict", secure: process.env.NODE_ENV === "production",
      path: "/api/bookcrm/" + perspectiveRoute, expires: new Date(String(payload.expiresAt)),
    });
    return response;
  }
  const response = new NextResponse(await upstream.arrayBuffer(), { status: upstream.status, headers: responseHeaders });
  if (route === "bookcrm/demo/session" && (upstream.status === 401 || upstream.status === 404)) {
    response.cookies.delete({ name: tokenCookie, path: "/api/bookcrm" });
  }
  return response;
}

type RouteContext = { params: Promise<{ path: string[] }> };
export async function GET(request: NextRequest, context: RouteContext) { return proxyRequest(request, (await context.params).path); }
export async function POST(request: NextRequest, context: RouteContext) { return proxyRequest(request, (await context.params).path); }
export async function PATCH(request: NextRequest, context: RouteContext) { return proxyRequest(request, (await context.params).path); }
