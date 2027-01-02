import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { attendMissed } from "@/lib/assistant";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Winky contesta los mensajes que se quedaron sin atender. Solo la llama la base de datos, con un número de un solo uso. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar la asistente." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const ping = request.headers.get("X-Winkel-Ping") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(ping) || (await client.rpc("use_notice_ping", { p_ping: ping })).data !== true) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  after(() => attendMissed(client).catch((error) => console.error("Winky no pudo revisar los mensajes sin atender.", error)));
  return NextResponse.json({ received: true });
}
