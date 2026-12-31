import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { runSupply } from "@/lib/group-posts";
import { getAccessToken, getSupabaseClient, isPacking } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Sigue mandando la mercancía faltante a los grupos. La llama la base de datos cada minuto, con un número de un solo uso, y la pantalla de quien empaca. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío." }, { status: 503 });
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const ping = request.headers.get("X-Winkel-Ping") ?? "";
    const token = getAccessToken(request);
    const client = token && getSupabaseClient(token);
    const allowed = /^[0-9a-f-]{36}$/.test(ping) ? (await service.rpc("use_notice_ping", { p_ping: ping })).data === true : Boolean(token && client && await isPacking(client, token));
    if (!allowed) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
    return NextResponse.json({ sent: await runSupply(service) });
  } catch (error) {
    console.error("No se pudo seguir mandando la mercancía faltante.", error);
    return NextResponse.json({ error: "No se pudo mandar." }, { status: 500 });
  }
}
