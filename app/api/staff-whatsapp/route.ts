import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { sendCode } from "@/lib/whatsapp-code";
import { hasWhaticket } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });

/** Manda al WhatsApp de un empleado el código para confirmarlo. Lo pide el empleado para el suyo, o la administración para el de otro ("account"). */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return answer({ state: "failed" }, 503);
  const token = getAccessToken(request);
  const actor = token ? (await getSupabaseClient(token)?.auth.getUser(token))?.data.user : null;
  if (!actor) return answer({ state: "denied" }, 401);
  const body = (await request.json().catch(() => null) ?? {}) as { phone?: unknown; account?: unknown };
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const { data, error } = await client.rpc("start_staff_whatsapp", {
      p_actor: actor.id, p_account: typeof body.account === "string" && uuid.test(body.account) ? body.account : null, p_phone: typeof body.phone === "string" ? body.phone.slice(0, 30) : "",
    });
    if (error) throw error;
    // El código solo viaja por WhatsApp: aquí nunca se le devuelve a la página.
    const { code, phone, ...started } = data as { state: string; id?: string; wait?: number; code?: string; phone?: string };
    const failure = code && phone && (!hasWhaticket() || await sendCode(phone, "", code, `*${code}* es el código para confirmar tu WhatsApp en el sistema de Winkel.\n\nEscríbelo en la pantalla, o dáselo a la administración si te está registrando. Vence en 15 minutos.`));
    return answer({ ...started, ...(failure && { undelivered: true }) });
  } catch (cause) {
    console.error("No se pudo mandar el código al WhatsApp del empleado.", cause);
    return answer({ state: "failed" }, 503);
  }
}
