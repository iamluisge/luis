import { createHash } from "node:crypto";
import { createClient, type AuthError } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { acceptanceOf } from "@/lib/acceptance";
import { provinces, zones } from "@/lib/dominican-republic";
import { emailAddress, hasEmail } from "@/lib/email";
import { usernameOf } from "@/lib/staff";
import { sendCode } from "@/lib/whatsapp-code";
import { hasWhaticket } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown) => typeof value === "string" ? value.trim().slice(0, 300) : "";
const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Por qué no se aceptó el correo o la contraseña. */
function refused(error: AuthError) {
  if (error.code === "email_exists") return answer({ state: "taken" });
  if (error.code === "weak_password") return answer({ state: "password" });
  if (error.code === "email_address_invalid" || error.code === "validation_failed") return answer({ state: "email" });
  throw error;
}

/** Recupera la cuenta de quien solo se acuerda de su teléfono. "phone": manda el código. "id" y "code": lo comprueba. Con "data" además, guarda los datos nuevos y el acceso. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasWhaticket()) return answer({ state: "failed" }, 503);
  const body = (await request.json().catch(() => null) ?? {}) as { phone?: unknown; id?: unknown; code?: unknown; email?: unknown; password?: unknown; accepted?: unknown; data?: Record<string, unknown> };
  const recovery = typeof body.id === "string" && id.test(body.id) ? body.id : null;
  const code = text(body.code).replace(/\D/g, "");
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  try {
    if (!code) {
      const from = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
      const { data, error } = await client.rpc("start_phone_recovery", { p_phone: text(body.phone), p_origin: createHash("sha256").update(`winkel ${from}`).digest("hex").slice(0, 32), p_id: recovery });
      if (error) throw error;
      const { code: secret, phone, ...started } = data as { state: string; id?: string; wait?: number; code?: string; phone?: string };
      // El código solo viaja por WhatsApp: aquí nunca se le devuelve a la página.
      const failure = secret && phone && await sendCode(phone, "", secret, `*${secret}* es tu código para recuperar tu cuenta de Winkel.\n\nEscríbelo en la página. Vence en 15 minutos.\n\nNo se lo des a nadie: con él se cambia el acceso a tu cuenta. Si no lo pediste, no hagas nada.`);
      return answer({ ...started, ...(failure && { undelivered: true }) });
    }
    if (!recovery) return answer({ state: "expired" });

    if (!body.data) {
      const { data, error } = await client.rpc("enter_phone_recovery", { p_id: recovery, p_code: code });
      if (error) throw error;
      return answer(data as Record<string, unknown>);
    }

    const email = text(body.email).toLowerCase();
    const { password } = body;
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200 || usernameOf(email)) return answer({ state: "email" });
    if (typeof password !== "string" || password.length < 8 || password.length > 72) return answer({ state: "password" });
    const accepted = acceptanceOf(body.accepted);
    if (!accepted) return answer({ state: "consent" });
    const person = Object.fromEntries(["first_name", "last_name", "province", "municipality", "sector", "address"].map((field) => [field, text(body.data?.[field])]));
    const fits = (field: string, least: number, most: number) => person[field].length >= least && person[field].length <= most;
    if (!fits("first_name", 2, 60) || !fits("last_name", 2, 60) || !fits("sector", 2, 80) || !fits("address", 5, 250)
      || !(provinces as readonly string[]).includes(person.province) || !zones[person.province]?.includes(person.municipality)) return answer({ state: "data" });

    const { data, error } = await client.rpc("save_phone_recovery", { p_id: recovery, p_code: code, p_email: email, p_data: person });
    if (error) throw error;
    const saved = data as { state: string; account?: string; phone?: string; email?: string };
    const access = { email, password, email_confirm: true, user_metadata: { ...person, full_name: `${person.first_name} ${person.last_name}`, phone: saved.phone }, app_metadata: accepted };
    if (saved.state === "fresh") {
      // El número es de alguien del equipo: su cuenta del panel no se toca, y aquí se le abre una de cliente aparte.
      const { data: made, error: madeError } = await client.auth.admin.createUser(access);
      if (madeError) return refused(madeError);
      const { data: opened, error: openError } = await client.rpc("open_fresh_account", { p_id: recovery, p_code: code, p_account: made.user.id });
      if (openError || !opened) {
        // A medias no se queda: si no, ese teléfono y ese correo saldrían ocupados al intentarlo otra vez.
        await client.auth.admin.deleteUser(made.user.id);
        throw openError ?? new Error("La cuenta nueva no quedó con su teléfono.");
      }
      return answer({ state: "saved" });
    }
    if (saved.state !== "saved" || !saved.account) return answer({ state: saved.state });
    // Su WhatsApp ya probó que la cuenta es suya. Al cambiar la contraseña se cierran las sesiones que estuvieran abiertas.
    const { error: accessError } = await client.auth.admin.updateUserById(saved.account, access);
    if (accessError) return refused(accessError);
    const { error: closeError } = await client.rpc("close_phone_recovery", { p_id: recovery });
    if (closeError) console.error("No se pudo cerrar la recuperación de una cuenta.", closeError);
    // Al correo de antes se le avisa, por si no fue su dueño quien lo cambió.
    if (saved.email && saved.email !== email && hasEmail()) {
      await emailAddress(client, saved.email, `recuperada-${recovery}`, "Cambió el acceso a tu cuenta de Winkel", "Tu cuenta de Winkel ahora entra con otro correo y otra contraseña. Se cambió con un código que enviamos a tu WhatsApp.\n\nSi fuiste tú, no hagas nada. Si no fuiste tú, escríbele a Winkel por WhatsApp enseguida.")
        .catch((cause) => console.error("No salió el aviso al correo anterior.", cause));
    }
    return answer({ state: "saved" });
  } catch (cause) {
    console.error("No se pudo recuperar la cuenta con el teléfono.", cause);
    return answer({ state: "failed" }, 503);
  }
}
