import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { sendAccountLink } from "@/lib/account-email";
import { hasEmail } from "@/lib/email";
import { usernameOf } from "@/lib/staff";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mail = (value: unknown) => typeof value === "string" && value.includes("@") ? value : null;

/** El servicio de cuentas contesta un error cualquiera cuando el correo ya es de otra: aquí se averigua si fue por eso. */
async function emailInUse(url: string, key: string, email: string) {
  const response = await fetch(`${url}/auth/v1/admin/users?per_page=50&filter=${encodeURIComponent(email)}`, { headers: { apikey: key, Authorization: `Bearer ${key}` }, cache: "no-store" }).catch(() => null);
  const found = response?.ok ? await response.json().catch(() => null) as { users?: { email?: string }[] } | null : null;
  return Boolean(found?.users?.some((user) => user.email?.toLowerCase() === email));
}

/** Manda el enlace que confirma el correo de una cuenta nueva ("account" o "email"; con "change", a otro correo, si lo escribió mal) o el que cambia la contraseña ("recover"). */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasEmail()) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  const body = (await request.json().catch(() => null) ?? {}) as { account?: unknown; email?: unknown; recover?: unknown; change?: unknown };
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const byEmail = mail(body.email);
  const recover = mail(body.recover);
  try {
    // Por correo no se dice si tiene cuenta o no: siempre la misma respuesta.
    if (recover) {
      const { data: account, error } = await client.rpc("start_recovery", { p_email: recover });
      if (error) throw error;
      if (account) await sendAccountLink(client, account as string, "recover");
      return NextResponse.json({ state: "asked" });
    }
    let account = typeof body.account === "string" && id.test(body.account) ? body.account : null;
    if (byEmail) {
      const { data, error } = await client.rpc("account_to_confirm", { p_email: byEmail });
      if (error) throw error;
      if (!data) return NextResponse.json({ state: "asked" });
      account = data as string;
    }
    if (!account) return NextResponse.json({ error: "ACCOUNT_REQUIRED" }, { status: 400 });
    const wanted = !byEmail && typeof body.change === "string" ? body.change.trim().toLowerCase() : null;
    if (wanted !== null && (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(wanted) || wanted.length > 200 || usernameOf(wanted))) return NextResponse.json({ state: "email" });
    const { data: state, error } = await client.rpc("start_email_check", { p_account: account });
    if (error) throw error;
    if (state === "send" && wanted) {
      // Solo llega aquí una cuenta sin confirmar. El enlace nuevo, que sale enseguida, anula el que se mandó al correo equivocado.
      const { error: changeError } = await client.auth.admin.updateUserById(account, { email: wanted });
      if (changeError && (changeError.code === "email_exists" || await emailInUse(url, serviceKey, wanted))) return NextResponse.json({ state: "taken" });
      if (changeError?.code === "email_address_invalid" || changeError?.code === "validation_failed") return NextResponse.json({ state: "email" });
      if (changeError) throw changeError;
    }
    if (state === "send") await sendAccountLink(client, account, "confirm");
    return NextResponse.json({ state: byEmail ? "asked" : state === "send" ? "sent" : state });
  } catch (cause) {
    console.error("No se pudo mandar el enlace del correo.", cause);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
