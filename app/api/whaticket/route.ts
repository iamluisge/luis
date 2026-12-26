import { createHmac, timingSafeEqual } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { attendChat, offerReturned } from "@/lib/assistant";

export const runtime = "nodejs";
export const maxDuration = 60;

/** El secreto del flujo sale del token, para no guardar otro. Si el token cambia, hay que volver a ponerlo en el flujo de WhaTicket. */
const webhookSecret = (token: string) => createHmac("sha256", token).update("winkel-asistente").digest("hex");

/** WhaTicket firma "fecha.cuerpo" con el secreto del flujo: X-Whaticket-Signature: t=fecha,v1=firma. */
function isSigned(header: string | null, body: string, secret: string) {
  const parts = new Map((header ?? "").split(",").map((part) => { const at = part.indexOf("="); return [part.slice(0, at).trim(), part.slice(at + 1).trim()]; }));
  const expected = createHmac("sha256", secret).update(`${parts.get("t")}.${body}`).digest();
  const received = Buffer.from(parts.get("v1") ?? "", "hex");
  return received.length === expected.length && timingSafeEqual(received, expected);
}

/** El chat del aviso: "ticketId", o el "id" de "ticket" o "chat". */
function findTicket(value: unknown, name = ""): string | null {
  if (typeof value === "string") return /^(ticketId|chatId)$/.test(name) && /^[\w-]{8,64}$/.test(value) ? value : null;
  if (typeof value !== "object" || value === null) return null;
  if (/^(ticket|chat)$/.test(name) && "id" in value && typeof value.id === "string" && /^[\w-]{8,64}$/.test(value.id)) return value.id;
  for (const [key, child] of Object.entries(value)) {
    const found = findTicket(child, key);
    if (found) return found;
  }
  return null;
}

/** El aviso de cada mensaje recibido. Solo dice en qué chat: los mensajes se leen después de WhaTicket. */
export async function POST(request: Request) {
  const token = process.env.WHATICKET_TOKEN;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !url || !serviceKey) return NextResponse.json({ error: "Falta configurar la asistente." }, { status: 503 });
  const body = await request.text();
  if (!isSigned(request.headers.get("x-whaticket-signature"), body, webhookSecret(token))) return NextResponse.json({ error: "Firma no válida." }, { status: 401 });
  let ticket: string | null = null;
  try {
    ticket = findTicket(JSON.parse(body));
  } catch { /* no es JSON: no hay chat */ }
  if (!ticket) {
    console.error("El aviso de WhaTicket no dice de qué chat es.");
    return NextResponse.json({ error: "Falta el chat." }, { status: 400 });
  }
  const chat = ticket;
  // Se responde enseguida: WhaTicket repite el aviso si tarda.
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  after(() => attendChat(client, chat).catch((error) => console.error("La asistente de WhatsApp falló.", error)));
  // La base de datos no puede avisar sola de que volvió un producto: se mira con cada mensaje.
  after(() => offerReturned(client).catch((error) => console.error("Winky no pudo avisar de lo que volvió.", error)));
  return NextResponse.json({ received: true });
}
