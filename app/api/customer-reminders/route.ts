import { NextResponse } from "next/server";
import { dueText, dueVariables, greet, routeText, routeVariables, type DueOrder, type RouteToday } from "@/lib/reminders";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 30;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/**
 * Escribe por WhaTicket a los clientes elegidos: apartados por vencer o ruta que se confirma hoy.
 * La base de datos decide a quién puede escribirle cada vendedora.
 */
export async function POST(request: Request) {
  const client = getSupabaseClient(getAccessToken(request));
  if (!getAccessToken(request) || !client) return jsonError("Inicia sesión otra vez.", 401);
  const body = await request.json().catch(() => null) as { orders?: unknown; kind?: unknown } | null;
  const kind = body?.kind;
  if (!Array.isArray(body?.orders) || body.orders.length === 0 || body.orders.length > 500 || (kind !== "due" && kind !== "route")) return jsonError("Elige los clientes.", 400);
  if (!hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);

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

  const failure = await sendWhatsApp(
    recipients.map(({ phone, first_name: name, text, variables }) => ({ phone: phone!, name, body: greet(name, text), variables })),
    { campaign: kind === "due" ? "Apartados por vencer" : "Rutas de hoy", template: kind },
  );
  if (failure) return jsonError(sendFailures[failure].message, sendFailures[failure].status);
  const { error: markError } = await client.rpc("mark_contacted", { p_orders: recipients.map((order) => order.order_id), p_kind: kind });
  if (markError) console.error("Los mensajes salieron, pero no se pudo anotar.", markError);
  return NextResponse.json({ sent: recipients.length });
}
