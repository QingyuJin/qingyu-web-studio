import { NextResponse,type NextRequest } from "next/server";
import { createServerSupabaseClient } from "@/lib/supabase/server";
export async function GET(request:NextRequest) {
  const supabase=await createServerSupabaseClient();
  await supabase.auth.signOut();
  return NextResponse.redirect(new URL("/works/bookcrm/login",process.env.NODE_ENV==="production"?"https://www.qingyuweb.com":request.nextUrl.origin));
}
