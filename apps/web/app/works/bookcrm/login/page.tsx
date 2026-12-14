import { Suspense } from "react";
import type { Metadata } from "next";
import { LoginForm } from "@/app/login/login-form";

export const metadata:Metadata={title:"BookCRM 店家登入",robots:{index:false,follow:false}};
export default function BookCrmLogin() {
  return <main className="mx-auto flex min-h-screen max-w-md flex-col justify-center px-6 py-16">
    <p className="text-sm text-[#557b72]">BookCRM</p><h1 className="mt-3 text-4xl font-semibold">店家登入</h1>
    <p className="mt-4 text-sm leading-7 text-[#65716d]">使用受邀的 Email 登入，開啟你的預約與行程。</p>
    <Suspense fallback={<p>準備登入…</p>}><LoginForm callbackPath="/works/bookcrm/auth/callback"/></Suspense>
  </main>;
}
