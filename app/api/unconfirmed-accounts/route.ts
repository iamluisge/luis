import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { emailAccount, hasEmail } from "@/lib/email";
import { letterHtml } from "@/lib/email-look";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { canRemind, missingWhatsApp, reminderWay, unconfirmedText, type Unconfirmed } from "@/lib/unconfirmed";
import { sendQueued } from "@/lib/whatsapp-queue";
import { hasWhaticket, sendFailures } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** Uno detrás de otro: el servicio de correos acepta dos por segundo. Al que no salió se le puede volver a mandar. */
async function sendEmails(service: SupabaseClient, people: Unconfirmed[]) {
  for (const person of people) {
    const letter = missingWhatsApp(person);
    try {
      await emailAccount(service, person.id, `falta-whatsapp-${person.id}-${Date.now()}`, letter.subject, `${letter.text}\n\n${letter.button.link}\n\n${letter.end}`, letterHtml(letter));
    } catch (cause) {
      console.error("No salió el recordatorio del WhatsApp por correo.", cause);
      const { error } = await service.from("email_reminders").delete().eq("profile_id", person.id);
      if (error) console.error("No se pudo anotar que el correo no salió.", error);
    }
    await new Promise((resolve) => setTimeout(resolve, 600));
  }
}

/** Le recuerda a cada cuenta elegida lo que le falta: por WhatsApp, confirmar el correo; por correo, confirmar el WhatsApp. Solo administradores: lo decide "live_list". */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = getSupabaseClient(token);
  if (!token || !client) return jsonError("Inicia sesión otra vez.", 401);
  const { accounts } = (await request.json().catch(() => null) ?? {}) as { accounts?: unknown };
  if (!Array.isArray(accounts) || accounts.length === 0 || accounts.length > 300) return jsonError("Elige los clientes.", 400);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);

  const { data, error } = await client.rpc("live_list", { p_what: "unconfirmed" });
  if (error) {
    console.error("No se pudieron cargar las cuentas sin confirmar.", error);
    return error.code === "42501" ? jsonError("Esta pantalla es solo para administradores.", 403) : jsonError("No se pudieron cargar los clientes.", 500);
  }
  const asked = new Set(accounts);
  const chosen = (data as Unconfirmed[]).filter((person) => asked.has(person.id) && canRemind(person, Date.now()));
  if (chosen.length === 0) return jsonError("A esos clientes ya se les avisó, o ya terminaron su registro.", 400);

  const byEmail = chosen.filter((person) => reminderWay(person) === "email");
  const byWhatsApp = chosen.filter((person) => reminderWay(person) === "whatsapp");
  if (byWhatsApp.length > 0 && !hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);
  if (byEmail.length > 0 && !hasEmail()) return jsonError("Falta conectar el servicio de correos.", 503);

  const { data: { user } } = await client.auth.getUser(token);
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const { data: queued, error: queueError } = await service.rpc("queue_unconfirmed", { p_rows: byWhatsApp.map((person, turn) => ({ id: person.id, body: unconfirmedText(person, turn) })), p_by: user?.id });
  const { data: taken, error: takeError } = queueError || byEmail.length === 0 ? { data: [], error: null } : await service.rpc("take_email_reminders", { p_accounts: byEmail.map(({ id }) => id) });
  if (queueError || takeError) {
    console.error("No se pudieron mandar los recordatorios del registro.", queueError ?? takeError);
    return jsonError("No se pudieron enviar los mensajes. Inténtalo otra vez.", 500);
  }
  const emails = byEmail.filter(({ id }) => (taken as string[]).includes(id));
  after(() => Promise.all([
    queued ? sendQueued(service).catch((cause) => console.error("No se pudo mandar el primer recordatorio del correo.", cause)) : null,
    sendEmails(service, emails),
  ]));
  return NextResponse.json({ queued, emailed: emails.length });
}
