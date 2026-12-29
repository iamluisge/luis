import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { sendAccountLink } from "@/lib/account-email";
import { hasEmail } from "@/lib/email";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const mail = (value: unknown) => typeof value === "string" && value.includes("@") ? value : null;

/** Manda el enlace que confirma el correo de una cuenta nueva ("account" o "email") o el que cambia la contraseña ("recover"). */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasEmail()) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  const body = (await request.json().catch(() => null) ?? {}) as { account?: unknown; email?: unknown; recover?: unknown };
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
    const { data: state, error } = await client.rpc("start_email_check", { p_account: account });
    if (error) throw error;
    if (state === "send") await sendAccountLink(client, account, "confirm");
    return NextResponse.json({ state: byEmail ? "asked" : state === "send" ? "sent" : state });
  } catch (cause) {
    console.error("No se pudo mandar el enlace del correo.", cause);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
