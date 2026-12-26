import type { Metadata } from "next";
import RouteInvite from "@/components/route-invite";

export const metadata: Metadata = { title: "¿Recibes tu pedido?", robots: { index: false, follow: false }, openGraph: { title: "Hoy preparamos los pedidos de tu zona", description: "Dinos si deseas recibir tu apartado de Winkel en esta entrega." } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <RouteInvite token={(await params).token} />;
}
