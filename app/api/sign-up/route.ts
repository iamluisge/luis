import { createHash } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { acceptanceOf } from "@/lib/acceptance";
import { sendAccountLink } from "@/lib/account-email";
import { hasEmail } from "@/lib/email";
import { ticketFor } from "@/lib/sign-up-ticket";
import { getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 30;

const fields = ["full_name", "first_name", "last_name", "phone", "province", "municipality", "sector", "address", "username"];
type Start = { state: "new" | "taken" | "pending" | "phone" | "phone_taken" | "many"; id?: string; same_phone?: boolean };

/** Con la contraseña correcta de una cuenta sin confirmar, el servicio contesta que falta el correo: así se sabe que es su dueño. */
async function pendingAccount(email: string, password: string) {
  const { error } = await getSupabaseClient()!.auth.signInWithPassword({ email, password });
  return error?.code === "email_not_confirmed";
}

/** Crea la cuenta de un cliente. Si la había creado y no la confirmó, sigue donde se quedó. Con "resume" solo la busca, al iniciar sesión. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasEmail()) return NextResponse.json({ state: "failed" }, { status: 503 });
  const body = (await request.json().catch(() => null) ?? {}) as { email?: unknown; password?: unknown; data?: Record<string, unknown>; accepted?: unknown; resume?: unknown };
  const email = typeof body.email === "string" ? body.email.trim().toLowerCase() : "";
  const { password } = body;
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 200) return NextResponse.json({ state: "email" });
  if (typeof password !== "string" || password.length < 8 || password.length > 72) return NextResponse.json({ state: "password" });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });

  try {
    if (body.resume === true) {
      if (!await pendingAccount(email, password)) return NextResponse.json({ state: "unknown" });
      const { data: account, error } = await client.rpc("account_to_confirm", { p_email: email });
      if (error) throw error;
      return NextResponse.json(account ? { state: "pending", account, ticket: ticketFor(account as string) } : { state: "unknown" });
    }

    const accepted = acceptanceOf(body.accepted);
    if (!accepted) return NextResponse.json({ state: "consent" });

    // Solo pasan los datos del formulario, y con un largo razonable.
    const data = Object.fromEntries(fields.flatMap((field) => {
      const value = body.data?.[field];
      return typeof value === "string" && value.trim() ? [[field, value.trim().slice(0, 300)]] : [];
    }));
    const from = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "";
    const { data: started, error: startError } = await client.rpc("start_sign_up", { p_email: email, p_phone: data.phone ?? "", p_origin: createHash("sha256").update(`winkel ${from}`).digest("hex").slice(0, 32) });
    if (startError) throw startError;
    const start = started as Start;
    if (start.state !== "new" && start.state !== "pending") return NextResponse.json({ state: start.state });

    let account = start.id;
    if (account && start.same_phone && await pendingAccount(email, password)) {
      const { error } = await client.auth.admin.updateUserById(account, { user_metadata: data, app_metadata: accepted });
      if (error) throw error;
    } else {
      // Con otra contraseña u otro teléfono se empieza de cero: los enlaces y códigos de antes dejan de servir.
      if (account) {
        const { error } = await client.auth.admin.deleteUser(account);
        if (error) throw error;
      }
      const { data: made, error } = await client.auth.admin.createUser({ email, password, email_confirm: false, user_metadata: data, app_metadata: accepted });
      if (error) {
        if (error.code === "email_exists") return NextResponse.json({ state: "taken" });
        if (error.code === "weak_password") return NextResponse.json({ state: "password" });
        if (error.code === "email_address_invalid" || error.code === "validation_failed") return NextResponse.json({ state: "email" });
        throw error;
      }
      account = made.user.id;
    }
    // Si el correo no sale ahora, la cuenta queda creada y se puede reenviar desde la página.
    let emailed = true;
    try {
      const { data: may, error } = await client.rpc("start_email_check", { p_account: account });
      if (error) throw error;
      if (may === "send") await sendAccountLink(client, account, "confirm");
    } catch (cause) {
      emailed = false;
      console.error("No salió el enlace del correo de una cuenta nueva.", cause);
    }
    return NextResponse.json({ state: "created", account, emailed, ticket: ticketFor(account) });
  } catch (cause) {
    console.error("No se pudo crear la cuenta.", cause);
    return NextResponse.json({ state: "failed" }, { status: 503 });
  }
}
