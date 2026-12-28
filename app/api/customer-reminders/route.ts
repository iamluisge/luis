import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { dueText, dueVariables, greet, routeText, routeVariables, type DueOrder, type RouteToday } from "@/lib/reminders";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { queueWhatsApp, sendQueued } from "@/lib/whatsapp-queue";
import { hasWhaticket, sendFailures } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/**
 * Pone en fila a los clientes elegidos: apartados por vencer o ruta que se confirma hoy. Los primeros 5 salen
 * enseguida, y los demás de 5 en 5 cada 5 minutos, para que WhatsApp no bloquee el número.
 * La base de datos decide a quién puede escribirle cada vendedora.
 */
export async function POST(request: Request) {
  const client = getSupabaseClient(getAccessToken(request));
  if (!getAccessToken(request) || !client) return jsonError("Inicia sesión otra vez.", 401);
  const body = await request.json().catch(() => null) as { orders?: unknown; kind?: unknown } | null;
  const kind = body?.kind;
  if (!Array.isArray(body?.orders) || body.orders.length === 0 || body.orders.length > 500 || (kind !== "due" && kind !== "route")) return jsonError("Elige los clientes.", 400);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);

  const { data, error } = await client.rpc(kind === "due" ? "due_orders" : "preparing_today");
  if (error) {
    console.error("No se pudieron cargar los clientes por avisar.", error);
    return error.code === "42501" ? jsonError("Tu puesto no puede escribir a estos clientes.", 403) : jsonError("No se pudieron cargar los clientes.", 500);
  }
  const asked = new Set(body.orders);
  const chosen = kind === "due"
    ? (data as DueOrder[]).map((order) => ({ ...order, text: dueText(order), variables: dueVariables(order) }))
    : (data as RouteToday[]).flatMap((route) => route.customers).map((order) => ({ ...order, text: routeText(order), variables: routeVariables(order) }));
  const recipients = chosen.filter((order) => order.phone && asked.has(order.order_id));
  if (recipients.length === 0) return jsonError("Ninguno de esos clientes tiene teléfono o sus apartados cambiaron.", 400);

  const { data: { user } } = await client.auth.getUser(getAccessToken(request));
  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const queued = await queueWhatsApp(service, recipients.map(({ order_id, phone, first_name: name, text, variables }) => ({ kind, order_id, phone: phone!, name, body: greet(name, text), variables, queued_by: user?.id })));
    after(() => sendQueued(service).catch((cause) => console.error("No se pudo mandar el primer grupo de avisos.", cause)));
    return NextResponse.json({ queued });
  } catch (cause) {
    console.error("No se pudieron poner en fila los avisos.", cause);
    return jsonError((cause as { code?: string }).code === "PGRST202" ? "Falta un paso: administración debe instalar en Supabase la cola de WhatsApp." : "No se pudieron enviar los mensajes. Inténtalo otra vez.", 500);
  }
}
