import { NextResponse,type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
import { bookCrmRedirect } from "@/lib/bookcrm-security";

export async function GET(request:NextRequest) {
  const origin=process.env.NODE_ENV==="production"?"https://www.qingyuweb.com":request.nextUrl.origin;
  const code=request.nextUrl.searchParams.get("code");
  const next=bookCrmRedirect(request.nextUrl.searchParams.get("next"));
  if(code) {
    const supabase=await createServerSupabaseClient();
    const {error}=await supabase.auth.exchangeCodeForSession(code);
    if(!error) return NextResponse.redirect(new URL(next,origin));
  }
  return NextResponse.redirect(new URL("/works/bookcrm/login?error=auth_callback_failed",origin));
}
