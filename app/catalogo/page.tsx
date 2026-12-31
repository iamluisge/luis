import type { Metadata } from "next";
import CustomerCatalog from "@/components/customer-catalog";
import "./catalogo.css";

export const metadata: Metadata = {
  title: "Catálogo",
  robots: { index: false, follow: false },
  openGraph: { title: "Catálogo de Winkel", description: "Todo lo que hay disponible para apartar. Elige y envíaselo a la vendedora.", images: ["/winkel-insignia.png"] },
};

export default function Page() {
  return <CustomerCatalog />;
}
