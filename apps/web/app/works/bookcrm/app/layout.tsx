import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./bookcrm.css";

export const metadata: Metadata = {
  title: { absolute: "MORI｜BookCRM" },
  robots: { index: false, follow: false, noarchive: true },
};

export default function BookCrmAppLayout({ children }: { children: ReactNode }) { return children; }
