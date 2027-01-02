import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { publicSite } from "@/lib/deliveries";
import { readConfirmKey } from "@/lib/email-link";

export const runtime = "nodejs";
export const maxDuration = 30;

const go = (link: string) => NextResponse.redirect(link, { status: 303, headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" } });

/** Lo abre el botón del correo. Confirma y entra en la cuenta; si no se puede, lleva a donde se pide otro enlace, se cambia el correo o se inicia sesión. */
export async function GET(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const query = new URL(request.url).searchParams;
  const account = query.get("cuenta") ?? "";
  if (!url || !serviceKey || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(account)) return go(publicSite());
  const pending = `${publicSite()}/?account=correo&cuenta=${account}`;
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const { data, error } = await client.auth.admin.getUserById(account);
    if (error?.status === 404) return go(pending);
    if (error) throw error;
    const { email, email_confirmed_at: confirmedAt } = data.user;
    const key = email ? readConfirmKey(account, email, query.get("llave") ?? "") : null;
    if (!email || !key) return go(pending);
    if (!confirmedAt) {
      const { error: confirmError } = await client.auth.admin.updateUserById(account, { email_confirm: true });
      if (confirmError) throw confirmError;
    }
    if (!key.enters) return go(pending);
    const { data: made, error: linkError } = await client.auth.admin.generateLink({ type: "magiclink", email, options: { redirectTo: `${publicSite()}/?account=verified` } });
    if (linkError) throw linkError;
    return go(made.properties.action_link);
  } catch (cause) {
    console.error("No se pudo confirmar el correo de una cuenta nueva.", cause);
    return go(pending);
  }
}
