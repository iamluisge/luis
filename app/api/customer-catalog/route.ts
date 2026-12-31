import { NextResponse } from "next/server";
import { catalogItems } from "@/lib/customer-catalog";
import { publicCatalog } from "@/lib/public-catalog";

export const runtime = "nodejs";
export const maxDuration = 30;

/** El catálogo que se manda por WhatsApp: lo mismo que está a la vista en la tienda, pero solo lo que queda. Pesa poco, para que abra rápido en cualquier teléfono. */
export async function GET() {
  const catalog = await publicCatalog();
  if (!catalog) return NextResponse.json({ error: "No se pudo cargar el catálogo." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ items: catalogItems(catalog.products) }, { headers: { "Cache-Control": catalog.complete ? "public, max-age=0, s-maxage=20, stale-while-revalidate=60" : "no-store" } });
}
