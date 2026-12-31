import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { canPost } from "@/lib/group-post";
import { findSupplyGroups } from "@/lib/group-posts";
import { getAccessToken, getSupabaseClient, isPacking } from "@/lib/supabase-server";
import { supplyMissing, type SupplyLine } from "@/lib/supply-groups";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

async function allowed(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  return token && client && await isPacking(client, token) ? client : null;
}

/** Qué grupos están en WhaTicket y a cuáles se les puede escribir. */
export async function GET(request: Request) {
  try {
    if (!await allowed(request)) return fail("Tu puesto no tiene acceso a preparar pedidos.", 403);
    if (!process.env.WHATICKET_TOKEN) return fail("Falta conectar WhaTicket.", 503);
    return NextResponse.json({ groups: (await findSupplyGroups()).map(({ key, name, lastReceived }) => ({ key, name, lastReceived })) });
  } catch (cause) {
    console.error("No se pudo buscar los grupos de la mercancía faltante.", cause);
    return fail("WhaTicket no respondió. Inténtalo otra vez en un momento.", 502);
  }
}

/** Pide a los grupos lo que le falta a un pedido. Lo que va a un grupo al que no se puede escribir se queda pendiente. */
export async function POST(request: Request) {
  try {
    const client = await allowed(request);
    if (!client) return fail("Tu puesto no tiene acceso a preparar pedidos.", 403);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey || !process.env.WHATICKET_TOKEN) return fail("Falta configurar el envío.", 503);
    const { order } = await request.json().catch(() => ({})) as { order?: unknown };
    if (typeof order !== "string" || !/^[0-9a-f-]{36}$/i.test(order)) return fail("Ese pedido no existe.", 400);
    const { data: { user } } = await client.auth.getUser(getAccessToken(request));
    if (!user) return fail("Inicia sesión otra vez.", 401);
    const { data: plan, error: planError } = await client.rpc("supply_plan", { p_order: order });
    if (planError) throw planError;
    const keys = [...new Set((plan as SupplyLine[]).map((line) => line.group_key))];
    if (keys.length === 0) return NextResponse.json({ added: 0 });
    const open = (await findSupplyGroups(keys)).filter(canPost);
    if (open.length === 0) return fail("Ahora mismo no se le puede escribir a ese grupo.", 409);
    const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: added, error } = await service.rpc("queue_supply", {
      p_order: order, p_by: user.id, p_groups: open.map(({ key, ticket, name }) => ({ key, ticket, name })),
      p_photos: client.storage.from("product-images").getPublicUrl("").data.publicUrl,
    });
    if (error) throw error;
    return NextResponse.json({ added });
  } catch (cause) {
    console.error("No se pudo pedir la mercancía faltante.", cause);
    const { code, message } = (cause ?? {}) as { code?: string; message?: string };
    return fail(code === "PGRST202" ? supplyMissing : message?.includes("WRONG_STATUS") ? "Este pedido ya no se está preparando. Recarga la página." : "No se pudo mandar. Inténtalo otra vez.", 500);
  }
}
