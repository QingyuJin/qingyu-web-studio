import type { Metadata } from "next";
import { cookies } from "next/headers";
import { notFound } from "next/navigation";
import PublicQuoteClient from "./public-quote-client";
import "../../works/quoteflow/app/quoteflow.css";
export const metadata: Metadata = { title: "正式報價｜QuoteFlow", description: "查看您的專屬報價內容並回覆。", robots: { index: false, follow: false }, referrer: "no-referrer" };
export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[\w-]{43}$/.test(token)) notFound();
  const demo = (await cookies()).has("quoteflow_demo_token");
  return <div className="qf-root"><PublicQuoteClient token={token} demo={demo} /></div>;
}
