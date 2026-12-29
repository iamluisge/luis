import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { hasCode } from "@/lib/phone-check";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
type Ticket = { id: string; channel: string; isGroup: boolean; contact: { number: string | null } | null };
type Message = { body: string | null; fromMe: boolean; isNote: boolean; createdAt: string };
type Look = { state: "look" | "waiting" | "passed" | "expired"; phone: string; code: string; since: string };

async function whaticket<Result>(path: string, body?: Record<string, unknown>) {
  const response = await fetch(`https://api.whaticket.com/api/v1${path}`, {
    method: body ? "POST" : "GET", cache: "no-store", signal: AbortSignal.timeout(10_000),
    headers: { Authorization: `Bearer ${process.env.WHATICKET_TOKEN}`, "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }),
  });
  if (!response.ok) throw new Error(`WhaTicket HTTP ${response.status}`);
  return await response.json() as Result;
}

/** El chat donde ese teléfono, y no otro, escribió el código después de pedirlo. */
async function findMessage({ phone, code, since }: Look) {
  const { tickets = [] } = await whaticket<{ tickets?: Ticket[] }>(`/tickets?searchParam=1${phone}`);
  // Los relojes de los dos lados pueden no ir iguales.
  const from = new Date(since).getTime() - 120_000;
  for (const ticket of tickets.filter((one) => one.channel === "WHATSAPP" && !one.isGroup && one.contact?.number?.replace(/\D/g, "") === `1${phone}`).slice(0, 3)) {
    const { messages = [] } = await whaticket<{ messages?: Message[] }>(`/tickets/${ticket.id}/messages`);
    if (messages.some((message) => !message.fromMe && !message.isNote && new Date(message.createdAt).getTime() >= from && hasCode(message.body ?? "", code))) return ticket.id;
  }
  return null;
}

/** Confirma el WhatsApp de una cuenta nueva: con "account" da el código, y con "check" mira si ya llegó el mensaje. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !process.env.WHATICKET_TOKEN) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  const body = (await request.json().catch(() => null) ?? {}) as { account?: unknown; phone?: unknown; check?: unknown };
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  if (typeof body.check === "string" && id.test(body.check)) {
    const check = body.check;
    const { data, error } = await client.rpc("look_phone_check", { p_id: check });
    if (error) {
      console.error("No se pudo buscar la confirmación.", error);
      return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
    }
    const look = data as Look;
    if (look.state !== "look") return NextResponse.json({ state: look.state });
    try {
      const ticket = await findMessage(look);
      if (!ticket) return NextResponse.json({ state: "waiting" });
      const { data: first, error: passError } = await client.rpc("pass_phone_check", { p_id: check });
      if (passError) throw passError;
      // Acaba de escribir: esta respuesta le llega sin gastar créditos.
      if (first) after(() => whaticket(`/tickets/${ticket}/messages`, { body: "✅ ¡Listo! Tu WhatsApp quedó confirmado. Vuelve a la página de Winkel para seguir.", signMessage: false }).catch((cause) => console.error("No se pudo contestar la confirmación.", cause)));
      return NextResponse.json({ state: "passed" });
    } catch (cause) {
      console.error("No se pudo mirar en WhatsApp.", cause);
      return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
    }
  }

  let account = typeof body.account === "string" && id.test(body.account) ? body.account : null;
  let phone: string | null = null;
  const token = getAccessToken(request);
  if (token) {
    const { data, error } = await getSupabaseClient(token)!.auth.getUser(token);
    if (error || !data.user) return NextResponse.json({ error: "ACCOUNT_REQUIRED" }, { status: 401 });
    account = data.user.id;
    // Solo quien ya entró en su cuenta le puede cambiar el teléfono.
    phone = typeof body.phone === "string" ? body.phone : null;
  }
  if (!account) return NextResponse.json({ error: "ACCOUNT_REQUIRED" }, { status: 400 });
  const { data, error } = await client.rpc("start_phone_check", { p_account: account, p_phone: phone });
  if (error) {
    const known = ["PHONE_TAKEN", "INVALID_PHONE", "TOO_MANY", "ACCOUNT_REQUIRED"].find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo empezar la confirmación.", error);
    return NextResponse.json({ error: known ?? "UNAVAILABLE" }, { status: known ? 400 : 503 });
  }
  return NextResponse.json(data);
}
