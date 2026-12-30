import type { Metadata } from "next";
import type { ReactNode } from "react";
import AdminShell from "@/components/admin-shell";
import "./panel.css";

export const metadata: Metadata = {
  title: "Panel",
  robots: { index: false, follow: false },
};

export default function AdminLayout({ children }: Readonly<{ children: ReactNode }>) {
  return <AdminShell>{children}</AdminShell>;
}
