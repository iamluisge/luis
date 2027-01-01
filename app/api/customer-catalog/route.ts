import { NextResponse, type NextRequest } from "next/server";
import { catalogItems } from "@/lib/customer-catalog";
import { liveRequest } from "@/lib/live-request";
import { publicCatalog } from "@/lib/public-catalog";

export const runtime = "nodejs";
export const maxDuration = 30;

/** El catálogo que se manda por WhatsApp: lo mismo que está a la vista en la tienda, pero solo lo que queda. Pesa poco, para que abra rápido en cualquier teléfono. */
export async function GET(request: NextRequest) {
  const { only, valid, cache } = liveRequest(request.nextUrl.searchParams);
  if (!valid) return NextResponse.json({ error: "Productos no válidos." }, { status: 400 });
  const catalog = await publicCatalog(only);
  if (!catalog) return NextResponse.json({ error: "No se pudo cargar el catálogo." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ items: catalogItems(catalog.products) }, { headers: { "Cache-Control": catalog.complete ? cache ?? "public, max-age=0, s-maxage=20, stale-while-revalidate=60" : "no-store" } });
}
