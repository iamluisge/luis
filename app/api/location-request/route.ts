import { NextResponse } from "next/server";
import { locationText, publicSite } from "@/lib/deliveries";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 30;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/**
 * Pide la ubicación a varios clientes de una vez por WhaTicket (help.whaticket.com, "API de Whaticket").
 * La base de datos decide a quién se le puede escribir: solo a los clientes de los pedidos de ese delivery.
 */
export async function POST(request: Request) {
  const accessToken = getAccessToken(request);
  const client = accessToken && getSupabaseClient(accessToken);
  if (!client) return jsonError("Inicia sesión otra vez.", 401);

  const body = await request.json().catch(() => null) as { orders?: unknown; driver?: unknown; day?: unknown } | null;
  const orders = Array.isArray(body?.orders) ? body.orders : [];
  if (orders.length === 0 || orders.length > 300 || !orders.every(isId)) return jsonError("Elige los pedidos.", 400);
  const driver = isId(body?.driver) ? body.driver : null;
  const day = body?.day === "hoy" ? "hoy" : "mañana";

  if (!hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);
  // Los clientes abren el enlace en la página pública: la pantalla tiene que existir allí.
  const page = await fetch(`${publicSite()}/ubicacion/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!page?.ok) return jsonError("La página para enviar la ubicación todavía no está publicada en tu web. No se envió ningún mensaje.", 503);

  const { data, error } = await client.rpc("location_recipients", { p_orders: orders, p_driver: driver });
  if (error) {
    console.error("No se pudo preparar la solicitud de ubicación.", error);
    return error.code === "42501" ? jsonError("Tu puesto no puede pedir ubicaciones.", 403) : jsonError("No se pudieron cargar los clientes.", 500);
  }
  const recipients = data as { token: string; name: string; phone: string; number: number }[];
  if (recipients.length === 0) return jsonError("Ninguno de esos clientes tiene teléfono o los pedidos cambiaron.", 400);

  const failure = await sendWhatsApp(recipients.map(({ token, name, phone, number }) => ({
    phone, name, body: locationText(name, number, day, token), variables: [name, String(number), day, `${publicSite()}/ubicacion/${token}`],
  })), { campaign: "Ubicaciones para entrega", template: "location" });
  if (failure) return jsonError(sendFailures[failure].message, sendFailures[failure].status);

  const { error: markError } = await client.rpc("mark_location_requested", { p_orders: orders, p_driver: driver });
  if (markError) console.error("Los mensajes salieron, pero no se pudo anotar.", markError);
  return NextResponse.json({ sent: recipients.length });
}
