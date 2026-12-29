import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { emailAccount, hasEmail } from "@/lib/email";
import { publicSite } from "@/lib/deliveries";

export const runtime = "nodejs";
export const maxDuration = 30;

const id = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

const page = (link: string) => `<div style="margin:0;padding:32px 16px;background:#f5f3f4;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:480px;margin:0 auto;padding:32px 28px;border-radius:20px;background:#fff;text-align:center">
<h1 style="margin:0 0 12px;font-size:24px">Confirma tu correo</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;color:#444">Toca el botón para terminar de crear tu cuenta en Winkel.</p>
<a href="${link.replace(/&/g, "&amp;")}" style="display:inline-block;padding:16px 32px;border-radius:999px;background:#111;color:#fff;font-size:16px;font-weight:bold;text-decoration:none">Confirmar mi correo</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#777">El enlace vence en 1 hora. Si no creaste esta cuenta, no hagas nada.</p>
</div></div>`;

/** Manda a una cuenta nueva el enlace que confirma su correo, por el mismo servicio de los demás correos de la tienda. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasEmail()) return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  const body = (await request.json().catch(() => null) ?? {}) as { account?: unknown; email?: unknown };
  const byEmail = typeof body.email === "string" && body.email.includes("@") ? body.email : null;
  if (!byEmail && !(typeof body.account === "string" && id.test(body.account))) return NextResponse.json({ error: "ACCOUNT_REQUIRED" }, { status: 400 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    let account = body.account as string;
    if (byEmail) {
      const { data, error } = await client.rpc("account_to_confirm", { p_email: byEmail });
      if (error) throw error;
      // No se dice si ese correo tiene cuenta o no.
      if (!data) return NextResponse.json({ state: "asked" });
      account = data as string;
    }
    const { data: state, error } = await client.rpc("start_email_check", { p_account: account });
    if (error) throw error;
    if (state !== "send") return NextResponse.json({ state: byEmail ? "asked" : state });
    const { data: found, error: findError } = await client.auth.admin.getUserById(account);
    if (findError || !found.user.email) throw findError ?? new Error("La cuenta no tiene correo.");
    // Este enlace confirma el correo y deja la sesión abierta.
    const { data: made, error: linkError } = await client.auth.admin.generateLink({ type: "magiclink", email: found.user.email, options: { redirectTo: `${publicSite()}/?account=verified` } });
    if (linkError) throw linkError;
    const link = made.properties.action_link;
    await emailAccount(client, account, `confirma-${account}-${Date.now()}`, "Confirma tu correo en Winkel", `Toca este enlace para confirmar tu correo y terminar de crear tu cuenta en Winkel:\n\n${link}\n\nVence en 1 hora. Si no creaste esta cuenta, no hagas nada.`, page(link));
    return NextResponse.json({ state: byEmail ? "asked" : "sent" });
  } catch (cause) {
    console.error("No se pudo mandar el enlace del correo.", cause);
    return NextResponse.json({ error: "UNAVAILABLE" }, { status: 503 });
  }
}
