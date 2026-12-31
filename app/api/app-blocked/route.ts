import { NextResponse } from "next/server";
import { readBlocked } from "@/lib/app-blocked-list";
import { getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";

/** Lo que la aplicación tiene que quitar de todo lo que recibe ("lib/app-guard.ts"). */
export async function GET() {
  const client = getSupabaseClient();
  const products = client && await readBlocked(client);
  if (!products) return NextResponse.json({ error: "No se pudo saber qué productos no salen en la aplicación." }, { status: 500, headers: { "Cache-Control": "no-store" } });
  return NextResponse.json({ products }, { headers: { "Cache-Control": "public, max-age=0, s-maxage=10, stale-while-revalidate=60" } });
}
