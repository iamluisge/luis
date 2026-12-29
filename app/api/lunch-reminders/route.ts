import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { clock } from "@/lib/attendance";
import { sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

/** La base de datos la llama cuando a alguien se le está acabando la hora de almuerzo. Trae un número de un solo uso que ella misma guardó. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const ping = request.headers.get("X-Winkel-Ping") ?? "";
  if (!/^[0-9a-f-]{36}$/.test(ping) || (await client.rpc("use_notice_ping", { p_ping: ping })).data !== true) return NextResponse.json({ error: "No autorizado." }, { status: 401 });

  const { data, error } = await client.rpc("claim_lunch_reminders");
  if (error) {
    console.error("No se pudo saber a quién se le acaba el almuerzo.", error);
    return NextResponse.json({ error: "No se pudo enviar." }, { status: 500 });
  }
  let sent = 0;
  await Promise.all((data as { profile_id: string; name: string; phone: string; ends_at: string }[]).map(async ({ profile_id: id, name, phone, ends_at: ends }) => {
    const minutes = Math.max(1, Math.round((Date.parse(ends) - Date.now()) / 60_000));
    const left = minutes === 1 ? "1 minuto" : `${minutes} minutos`;
    const text = `Tu hora de almuerzo está por terminar. En ${left}, a las ${clock(ends)}, debes marcar tu entrada y retomar tus labores.`;
    const failure = await sendWhatsApp([{ phone, name, variables: [name, text], body: `Hola, ${name.split(" ")[0]}. 👋\n\n⏰ ${text}\n\nGracias por tu puntualidad.\n*Winkel*` }], { campaign: "Hora de almuerzo", template: "system", urgent: true });
    if (!failure) return void sent++;
    console.error(`No salió el aviso de almuerzo: ${failure}`);
    // Con los demás fallos pudo haber salido: no se repite.
    if (failure === "rejected") {
      const { error: releaseError } = await client.rpc("release_lunch_reminder", { p_profile: id });
      if (releaseError) console.error("El aviso de almuerzo no se podrá repetir.", releaseError);
    }
  }));
  return NextResponse.json({ sent });
}
