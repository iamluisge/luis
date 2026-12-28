import type { Metadata } from "next";
import OrderReceipt from "@/components/order-receipt";

export const metadata: Metadata = { title: "Pre-factura", robots: { index: false, follow: false }, openGraph: { title: "Tu pre-factura de Winkel", description: "Abre el enlace para ver los artículos y el total." } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <OrderReceipt token={(await params).token} />;
}
