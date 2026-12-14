import { Suspense } from "react";
import { LoginForm } from "@/app/login/login-form";

export default function QuoteFlowLogin() {
  return <main className="qf-welcome"><a href="/works/quoteflow" className="qf-brand"><span>Q</span>QuoteFlow</a><p className="qf-eyebrow">Qingyu Core · 公司帳號</p><h1>回到你的工作區。</h1><p>使用公司已受邀的 Email 登入。<br />權限與公司資料沿用 Qingyu Core。</p><Suspense><LoginForm callbackPath="/works/quoteflow/app/auth/callback" /></Suspense><a href="/works/quoteflow/app/sales">先用獨立工作區體驗 →</a></main>;
}
