import { NextResponse, type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";

export async function GET(request: NextRequest) {
  const code = request.nextUrl.searchParams.get("code");
  const origin = request.headers.get("x-forwarded-host") === "www.qingyuweb.com" ? "https://www.qingyuweb.com" : request.nextUrl.origin;
  if (code) {
    const supabase = await createServerSupabaseClient();
    const { error } = await supabase.auth.exchangeCodeForSession(code);
    if (!error) return NextResponse.redirect(new URL("/works/quoteflow/app/sales?mode=authenticated", origin));
  }
  return NextResponse.redirect(new URL("/works/quoteflow/app/login?error=auth_callback_failed", origin));
}
