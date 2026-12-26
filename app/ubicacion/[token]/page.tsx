import type { Metadata } from "next";
import ShareLocation from "@/components/share-location";

export const metadata: Metadata = { title: "Enviar mi ubicación", robots: { index: false, follow: false } };

export default async function Page({ params }: { params: Promise<{ token: string }> }) {
  return <ShareLocation token={(await params).token} />;
}
