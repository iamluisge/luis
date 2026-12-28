import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { checkBalance, hasCostsKey, spentSince, utcDay } from "@/lib/ai-balance";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** Solo el dueño ve y anota el saldo. */
async function ownerClient(request: Request) {
  const token = getAccessToken(request);
  const client = getSupabaseClient(token);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !client || !url || !serviceKey) return null;
  const { data: { user } } = await client.auth.getUser(token);
  if (!user) return null;
  const { data } = await client.from("profiles").select("is_owner").eq("id", user.id).maybeSingle();
  return data?.is_owner === true ? createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }) : null;
}

export async function GET(request: Request) {
  const client = await ownerClient(request);
  if (!client) return jsonError("Solo el administrador principal puede verlo.", 403);
  try {
    const balance = await checkBalance(client, true);
    return NextResponse.json({ connected: hasCostsKey(), left: balance ? Number(balance.left_amount) : null, checkedAt: balance?.checked_at ?? null });
  } catch (error) {
    console.error("No se pudo mirar el saldo de OpenAI.", error);
    return jsonError("No se pudo consultar OpenAI. Revisa la clave de administración.", 502);
  }
}

export async function POST(request: Request) {
  const client = await ownerClient(request);
  if (!client) return jsonError("Solo el administrador principal puede cambiarlo.", 403);
  const amount = Number((await request.json().catch(() => null) as { amount?: unknown } | null)?.amount);
  if (!Number.isFinite(amount) || amount < 0 || amount > 100_000) return jsonError("Escribe el saldo en dólares, por ejemplo: 20.", 400);
  if (!hasCostsKey()) return jsonError("Falta conectar la clave de administración de OpenAI.", 503);
  try {
    const now = new Date();
    const since = utcDay(now);
    const { error } = await client.from("ai_balance").upsert({ id: true, amount, since, spent_before: await spentSince(since), saved_at: now.toISOString(), left_amount: amount, checked_at: now.toISOString() });
    if (error) throw error;
    return NextResponse.json({ connected: true, left: amount, checkedAt: now.toISOString() });
  } catch (error) {
    console.error("No se pudo guardar el saldo de OpenAI.", error);
    return jsonError("No se pudo guardar. Inténtalo otra vez.", 502);
  }
}
