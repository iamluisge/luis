import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isTicketOf } from "@/lib/sign-up-ticket";

export const runtime = "nodejs";
export const maxDuration = 15;

/** La página donde alguien se registra pregunta si ya confirmó su correo, quizás en otro equipo. Si es así y trae su prueba, recibe una llave de un solo uso para entrar. */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ state: "failed" }, { status: 503 });
  const { account, ticket } = (await request.json().catch(() => null) ?? {}) as { account?: unknown; ticket?: unknown };
  if (typeof account !== "string" || !/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(account)) return NextResponse.json({ state: "failed" }, { status: 400 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const { data, error } = await client.auth.admin.getUserById(account);
    if (error?.status === 404) return NextResponse.json({ state: "unknown" });
    if (error) throw error;
    if (!data.user.email_confirmed_at || !data.user.email) return NextResponse.json({ state: "waiting" });
    if (!isTicketOf(account, ticket)) return NextResponse.json({ state: "confirmed" });
    const { data: made, error: linkError } = await client.auth.admin.generateLink({ type: "magiclink", email: data.user.email });
    if (linkError) throw linkError;
    return NextResponse.json({ state: "enter", email: data.user.email, token: made.properties.hashed_token });
  } catch (cause) {
    console.error("No se pudo saber si ya confirmó su correo.", cause);
    return NextResponse.json({ state: "failed" }, { status: 503 });
  }
}
