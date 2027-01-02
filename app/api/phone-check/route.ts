import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { sendCode } from "@/lib/whatsapp-code";
import { hasWhaticket } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Confirma el WhatsApp de una cuenta nueva: con "account" le manda un código a su teléfono, y con "check" y "code" comprueba el que escribió. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasWhaticket()) return fail("UNAVAILABLE", 503);
  const body = (await request.json().catch(() => null) ?? {}) as { account?: unknown; phone?: unknown; again?: unknown; check?: unknown; code?: unknown };
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  if (typeof body.check === "string" && id.test(body.check)) {
    const { data, error } = await client.rpc("enter_phone_code", { p_id: body.check, p_code: typeof body.code === "string" ? body.code.replace(/\D/g, "") : "" });
    if (error) {
      console.error("No se pudo comprobar el código.", error);
      return fail("UNAVAILABLE", 503);
    }
    return NextResponse.json({ state: data });
  }

  let account = typeof body.account === "string" && id.test(body.account) ? body.account : null;
  let phone: string | null = null;
  const token = getAccessToken(request);
  if (token) {
    const { data, error } = await getSupabaseClient(token)!.auth.getUser(token);
    if (error || !data.user) return fail("ACCOUNT_REQUIRED", 401);
    account = data.user.id;
    phone = typeof body.phone === "string" ? body.phone : null;
  }
  if (!account) return fail("ACCOUNT_REQUIRED", 400);
  if (!token && typeof body.phone === "string") {
    // Sin haber entrado solo se corrige un registro a medias, desde la misma página donde se hizo: una cuenta ya confirmada no se toca.
    const { data, error } = await client.auth.admin.getUserById(account);
    if (error || !data.user) return fail("ACCOUNT_REQUIRED", 400);
    if (data.user.email_confirmed_at) return fail("EMAIL_CONFIRMED", 400);
    phone = body.phone;
  }
  const { data, error } = await client.rpc("send_phone_code", { p_account: account, p_phone: phone, p_again: body.again === true });
  if (error) {
    const known = ["PHONE_TAKEN", "INVALID_PHONE", "TOO_MANY", "ACCOUNT_REQUIRED"].find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo empezar la confirmación.", error);
    return fail(known ?? "UNAVAILABLE", known ? 400 : 503);
  }
  const { code, name, ...check } = data as { id?: string; phone: string | null; wait?: number; passed?: true; code?: string; name?: string };
  if (!code || !check.phone) return NextResponse.json(check);
  // El código solo viaja por WhatsApp: aquí nunca se le devuelve a la página.
  const failure = await sendCode(check.phone, name ?? "", code, `*${code}* es tu código para confirmar tu WhatsApp en Winkel.\n\nEscríbelo en la página. Vence en 15 minutos. No se lo des a nadie.`);
  return NextResponse.json({ ...check, ...(failure && { undelivered: true }) });
}
