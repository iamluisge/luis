import type { Metadata } from "next";
import DeleteAccount from "@/components/delete-account";

export const metadata: Metadata = { title: "Eliminar mi cuenta" };

export default function Page() {
  return <DeleteAccount />;
}
