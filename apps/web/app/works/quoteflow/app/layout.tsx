import type { ReactNode } from "react";
import type { Metadata } from "next";
import "./quoteflow.css";
export const metadata: Metadata = { title: "QuoteFlow｜報價工作區", robots: { index: false, follow: false } };
export default function Layout({ children }: { children: ReactNode }) { return <div className="qf-root">{children}</div>; }
