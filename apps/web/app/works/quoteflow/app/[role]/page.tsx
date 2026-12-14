import { notFound } from "next/navigation";
import QuoteFlowClient from "../quoteflow-client";
export default async function Page({ params }: { params: Promise<{ role: string }> }) {
  const { role } = await params;
  if (!["sales", "manager", "admin", "customer"].includes(role)) notFound();
  return <QuoteFlowClient initialRole={role as "sales" | "manager" | "admin" | "customer"} />;
}
