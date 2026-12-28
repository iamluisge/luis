import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { cleanLink, winBackText } from "@/lib/win-back";
import { sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Puede salir por otro número, para no arriesgar el de la tienda. */
const send = (phone: string, name: string, body: string) => sendWhatsApp([{ phone, name: name || phone, body, variables: [] }], { campaign: "Clientes anteriores", template: "winBack", urgent: true, needsCredits: true, connectionId: process.env.WHATICKET_WINBACK_CONNECTION_ID });

/** Con el número de un solo uso de la base de datos manda el próximo de la lista. Con la sesión del dueño manda una prueba al teléfono que él escriba. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publicKey = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !publicKey || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío." }, { status: 503 });
  const auth = { autoRefreshToken: false, persistSession: false };

  const token = request.headers.get("Authorization");
  if (token) {
    const owner = createClient(url, publicKey, { auth, global: { headers: { Authorization: token } } });
    if ((await owner.rpc("win_back_state")).error) return NextResponse.json({ error: "Solo el administrador principal puede mandar la prueba." }, { status: 403 });
    const { phone, name, link, turn } = await request.json().catch(() => ({})) as { phone?: string; name?: string; link?: string; turn?: number };
    if (!phone || !/^(809|829|849)\d{7}$/.test(phone)) return NextResponse.json({ error: "Escribe un teléfono dominicano de 10 números." }, { status: 400 });
    const failure = await send(phone, name ?? "", winBackText(name ?? "", cleanLink(link ?? ""), Number(turn) || 0));
    return failure ? NextResponse.json({ error: sendFailures[failure].message }, { status: sendFailures[failure].status }) : NextResponse.json({ sent: true });
  }

  const client = createClient(url, serviceKey, { auth });
  const ping = request.headers.get("X-Winkel-Ping") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(ping) || (await client.rpc("use_notice_ping", { p_ping: ping })).data !== true) return NextResponse.json({ error: "No autorizado." }, { status: 401 });
  const { data, error } = await client.rpc("claim_win_back");
  if (error) {
    console.error("No se pudo tomar el próximo cliente anterior.", error);
    return NextResponse.json({ error: "No se pudo enviar." }, { status: 500 });
  }
  const next = data as { id: number; phone: string; name: string; link: string } | null;
  if (!next) return NextResponse.json({ sent: false });
  const failure = await send(next.phone, next.name, winBackText(next.name, next.link, next.id));
  const { error: finishError } = await client.rpc("finish_win_back", { p_id: next.id, p_sent: !failure });
  if (finishError) console.error(`No se pudo anotar el envío ${next.id} a un cliente anterior.`, finishError);
  return NextResponse.json({ sent: !failure });
}
