import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { sendQueued } from "@/lib/whatsapp-queue";

export const runtime = "nodejs";
export const maxDuration = 60;

/** La base de datos la llama cuando le toca salir al próximo grupo de avisos. Trae un número de un solo uso que ella misma guardó. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const ping = request.headers.get("X-Winkel-Ping") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(ping) || (await client.rpc("use_notice_ping", { p_ping: ping })).data !== true) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  try {
    return NextResponse.json({ sent: await sendQueued(client) });
  } catch (error) {
    console.error("No se pudo mandar el próximo grupo de avisos.", error);
    return NextResponse.json({ error: "No se pudo enviar." }, { status: 500 });
  }
}
