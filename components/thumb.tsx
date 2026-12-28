import Image from "next/image";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Miniatura de un artículo: la foto de su color o, si no tiene, la primera del producto. */
export default function Thumb({ photos, option }: { photos: { color: string; storage_path: string; sort_order: number }[]; option?: { color: string; design: string } }) {
  const sorted = [...photos].sort((first, second) => first.sort_order - second.sort_order);
  const photo = sorted.find((item) => item.color === (option?.color || option?.design)) ?? sorted[0];
  const url = photo && getSupabaseBrowserClient()?.storage.from("product-images").getPublicUrl(photo.storage_path).data.publicUrl;
  return <span className="order-thumb">{url ? <Image src={url} alt="" width={72} height={72} /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 4v10l-8 4-8-4V7ZM4 7l8 4 8-4M12 11v10" /></svg>}</span>;
}
