import { NextResponse, type NextRequest } from "next/server";
import { publicCatalog } from "@/lib/public-catalog";

export const runtime = "nodejs";
export const maxDuration = 30;

/**
 * Lo que se ve en la tienda, igual para todos. Vercel guarda la última copia y la entrega al instante; si ya tiene más de unos segundos, la renueva por detrás.
 * Con "?ahora" llega recién sacada de la base de datos: la tienda la pide después de pintar la copia.
 */
export async function GET(request: NextRequest) {
  const catalog = await publicCatalog();
  if (!catalog) return NextResponse.json({ error: "No se pudo cargar el inventario." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  const fresh = request.nextUrl.searchParams.has("ahora");
  const { products, complete } = catalog;
  return NextResponse.json({ products }, { headers: { "Cache-Control": fresh || !complete ? "no-store" : "public, max-age=0, s-maxage=20, stale-while-revalidate=86400" } });
}
