import { NextResponse, type NextRequest } from "next/server";
import { liveRequest } from "@/lib/live-request";
import { publicCatalog } from "@/lib/public-catalog";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Lo que se ve en la tienda, igual para todos. Vercel guarda la última copia y la entrega al instante; si ya tiene más de unos segundos, la renueva por detrás.
 * Con "?v=" y "?solo=" llega lo que acaba de cambiar. Con "?ahora" llega recién sacada de la base de datos: la tienda la pide después de pintar la copia.
 */
export async function GET(request: NextRequest) {
  const { only, valid, cache } = liveRequest(request.nextUrl.searchParams);
  if (!valid) return NextResponse.json({ error: "Productos no válidos." }, { status: 400 });
  const catalog = await publicCatalog(only);
  if (!catalog) return NextResponse.json({ error: "No se pudo cargar el inventario." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  const fresh = request.nextUrl.searchParams.has("ahora");
  const { products, complete } = catalog;
  return NextResponse.json({ products }, { headers: { "Cache-Control": fresh || !complete ? "no-store" : cache ?? "public, max-age=0, s-maxage=20, stale-while-revalidate=86400" } });
}
