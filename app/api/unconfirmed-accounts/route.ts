import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { canRemind, unconfirmedText, type Unconfirmed } from "@/lib/unconfirmed";
import { sendQueued } from "@/lib/whatsapp-queue";
import { hasWhaticket, sendFailures } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** Pone en fila el recordatorio de confirmar el correo para las cuentas elegidas. Solo administradores: lo decide "live_list". */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = getSupabaseClient(token);
  if (!token || !client) return jsonError("Inicia sesión otra vez.", 401);
  const { accounts } = (await request.json().catch(() => null) ?? {}) as { accounts?: unknown };
  if (!Array.isArray(accounts) || accounts.length === 0 || accounts.length > 300) return jsonError("Elige los clientes.", 400);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);

  const { data, error } = await client.rpc("live_list", { p_what: "unconfirmed" });
  if (error) {
    console.error("No se pudieron cargar las cuentas sin confirmar.", error);
    return error.code === "42501" ? jsonError("Esta pantalla es solo para administradores.", 403) : jsonError("No se pudieron cargar los clientes.", 500);
  }
  const asked = new Set(accounts);
  const chosen = (data as Unconfirmed[]).filter((person) => asked.has(person.id) && canRemind(person, Date.now()));
  if (chosen.length === 0) return jsonError("A esos clientes ya se les avisó, o ya confirmaron su correo.", 400);

  const { data: { user } } = await client.auth.getUser(token);
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: queued, error: queueError } = await service.rpc("queue_unconfirmed", { p_rows: chosen.map((person, turn) => ({ id: person.id, body: unconfirmedText(person, turn) })), p_by: user?.id });
  if (queueError) {
    console.error("No se pudieron poner en fila los recordatorios del correo.", queueError);
    return jsonError("No se pudieron enviar los mensajes. Inténtalo otra vez.", 500);
  }
  after(() => sendQueued(service).catch((cause) => console.error("No se pudo mandar el primer recordatorio del correo.", cause)));
  return NextResponse.json({ queued });
}
