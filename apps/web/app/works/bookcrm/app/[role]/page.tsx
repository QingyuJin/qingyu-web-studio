import { notFound } from "next/navigation";
import { BookCrmClient } from "../bookcrm-client";
import type { BookCrmRole } from "../types";

export default async function BookCrmRolePage({ params, searchParams }: {
  params: Promise<{ role: string }>;
  searchParams: Promise<{ organization?: string; mode?: string }>;
}) {
  const { role } = await params;
  const query = await searchParams;
  if (!["customer", "staff", "manager", "admin"].includes(role)) notFound();
  return <BookCrmClient role={role as BookCrmRole} live={query.mode === "live"} {...(query.organization ? { requestedOrganizationId: query.organization } : {})} />;
}
