import { NextResponse } from "next/server";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { waitingCustomers } from "@/lib/waiting";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Los clientes de WhatsApp sin respuesta. Solo administración y vendedoras. */
export async function GET(request: Request) {
  const token = getAccessToken(request);
  const client = token ? getSupabaseClient(token) : null;
  if (!token || !client) return jsonError("Inicia sesión.", 401);
  const { data: auth, error: authError } = await client.auth.getUser(token);
  // Si no se pudo ni preguntar, la sesión no tiene la culpa.
  if (authError && (!authError.status || authError.status >= 500)) return jsonError("No se pudo validar tu cuenta. Inténtalo otra vez en un momento.", 503);
  if (authError || !auth.user) return jsonError("Inicia sesión.", 401);
  const { data: profile, error } = await client.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
  if (error) {
    console.error("No se pudo comprobar quién pide los clientes que esperan.", error);
    return jsonError("No se pudo validar tu cuenta.", 500);
  }
  if (profile?.role !== "admin" && profile?.role !== "seller") return jsonError("Tu puesto no atiende clientes por WhatsApp.", 403);
  if (!process.env.WHATICKET_TOKEN) return jsonError("Falta conectar WhaTicket.", 503);
  try {
    return NextResponse.json({ customers: await waitingCustomers(client, new URL(request.url).searchParams.has("fresh")) });
  } catch (cause) {
    console.error("No se pudieron leer las conversaciones de WhaTicket.", cause);
    return jsonError("WhaTicket no respondió. Inténtalo otra vez en un momento.", 502);
  }
}
