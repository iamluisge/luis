import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { emailAddress, hasEmail } from "@/lib/email";
import { letterHtml } from "@/lib/email-look";
import { formatPhone } from "@/lib/dominican-republic";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket } from "@/lib/whaticket";
import { sendCode } from "@/lib/whatsapp-code";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** El cliente cambia su correo o su teléfono. Con "kind" y "target" se manda un código al nuevo; con "id" y "code" se comprueba y queda cambiado. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return answer({ state: "failed" }, 503);
  const token = getAccessToken(request);
  const { data: auth } = token ? await getSupabaseClient(token)!.auth.getUser(token) : { data: { user: null } };
  if (!auth.user) return answer({ state: "account" }, 401);
  const account = auth.user;
  const body = (await request.json().catch(() => null) ?? {}) as { kind?: unknown; target?: unknown; id?: unknown; code?: unknown };
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  try {
    if (typeof body.id !== "string") {
      const { kind } = body;
      if ((kind !== "phone" && kind !== "email") || typeof body.target !== "string") return answer({ state: "failed" }, 400);
      if (kind === "phone" ? !hasWhaticket() : !hasEmail()) return answer({ state: "failed" }, 503);
      const { data, error } = await client.rpc("start_account_change", { p_account: account.id, p_kind: kind, p_target: body.target });
      if (error) throw error;
      const { code, name, target, ...started } = data as { state: string; id?: string; wait?: number; target?: string; code?: string; name?: string };
      if (!code || !target) return answer({ ...started, target });
      // El código solo viaja al número o al correo nuevo: aquí nunca se le devuelve a la página.
      const undelivered = kind === "phone"
        ? await sendCode(target, name ?? "", code, `*${code}* es tu código para poner este número en tu cuenta de Winkel.\n\nEscríbelo en la página. Vence en 15 minutos. No se lo des a nadie.`)
        : await emailAddress(client, target, `cambio-${started.id}-${Date.now()}`, `${code} es tu código de Winkel`, `${code} es tu código para poner este correo en tu cuenta de Winkel.\n\nEscríbelo en la página. Vence en 15 minutos. No se lo des a nadie.\n\nSi no lo pediste, no hagas nada.`,
          letterHtml({ title: "Este es tu código", code, text: "Escríbelo en la página para poner este correo en tu cuenta de Winkel. Vence en 15 minutos. No se lo des a nadie.", end: "Si no lo pediste, no hagas nada." }))
          .then(() => null, (cause: unknown) => { console.error("No salió el código al correo nuevo.", cause); return "failed"; });
      return answer({ ...started, target, ...(undelivered && { undelivered: true }) });
    }

    if (!id.test(body.id)) return answer({ state: "expired" });
    const { data, error } = await client.rpc("finish_account_change", { p_account: account.id, p_id: body.id, p_code: typeof body.code === "string" ? body.code.replace(/\D/g, "") : "" });
    if (error) throw error;
    const done = data as { state: string; kind?: "phone" | "email"; target?: string };
    if (done.state !== "passed" || !done.target) return answer({ state: done.state });
    if (done.kind === "email") {
      const { error: emailError } = await client.auth.admin.updateUserById(account.id, { email: done.target, email_confirm: true });
      if (emailError?.code === "email_exists") return answer({ state: "taken" });
      if (emailError) throw emailError;
    }
    // Al correo de antes se le avisa, por si no fue su dueño quien lo cambió.
    if (account.email && hasEmail()) {
      const changed = done.kind === "email" ? "Tu cuenta de Winkel ahora tiene otro correo." : `Tu cuenta de Winkel ahora tiene otro teléfono: ${formatPhone(done.target)}.`;
      await emailAddress(client, account.email, `cambiado-${body.id}`, "Cambiaron los datos de tu cuenta de Winkel", `${changed}\n\nSi fuiste tú, no hagas nada. Si no fuiste tú, escríbele a Winkel por WhatsApp enseguida.`)
        .catch((cause: unknown) => console.error("No salió el aviso al correo anterior.", cause));
    }
    return answer(done);
  } catch (cause) {
    console.error("No se pudo cambiar el correo o el teléfono de una cuenta.", cause);
    return answer({ state: "failed" }, 503);
  }
}
