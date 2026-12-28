import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { cleanDay, locationText, maxLocationAsk, publicSite } from "@/lib/deliveries";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures } from "@/lib/whaticket";
import { queueWhatsApp, sendQueued } from "@/lib/whatsapp-queue";

export const runtime = "nodejs";
export const maxDuration = 60;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

const isId = (value: unknown): value is string => typeof value === "string" && /^[0-9a-f-]{36}$/i.test(value);

/**
 * Pide la ubicación a varios clientes por WhaTicket. Van en la fila: de uno en uno, y 5 cada 5 minutos.
 * La base de datos decide a quién se le puede escribir: solo a los clientes de los pedidos de ese delivery.
 */
export async function POST(request: Request) {
  const accessToken = getAccessToken(request);
  const client = accessToken && getSupabaseClient(accessToken);
  if (!client) return jsonError("Inicia sesión otra vez.", 401);

  const body = await request.json().catch(() => null) as { orders?: unknown; driver?: unknown; day?: unknown } | null;
  const orders = Array.isArray(body?.orders) ? body.orders : [];
  if (orders.length === 0 || !orders.every(isId)) return jsonError("Elige los pedidos.", 400);
  if (orders.length > maxLocationAsk) return jsonError(`Elige máximo ${maxLocationAsk} clientes cada vez, para que WhatsApp no bloquee el número.`, 400);
  const driver = isId(body?.driver) ? body.driver : null;
  const day = typeof body?.day === "string" ? cleanDay(body.day) : "";
  if (!day) return jsonError("Escribe cuándo entregas, en pocas palabras y sin enlaces.", 400);

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || !hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);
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

  const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  try {
    const { data: placed, error: placedError } = await service.from("customer_orders").select("id, public_token").in("id", orders);
    if (placedError) throw placedError;
    const idOf = new Map(placed.map(({ id, public_token: token }) => [String(token), String(id)]));
    await queueWhatsApp(service, recipients.map(({ token, name, phone, number }) => ({
      kind: "location", order_id: idOf.get(token), phone, name, body: locationText(name, number, day, token), variables: [name, String(number), day, `${publicSite()}/ubicacion/${token}`],
    })));
  } catch (cause) {
    console.error("No se pudieron poner en fila las ubicaciones.", cause);
    return jsonError("No se pudieron enviar los mensajes. Inténtalo otra vez.", 500);
  }
  after(() => sendQueued(service).catch((cause) => console.error("No se pudo mandar el primer grupo de ubicaciones.", cause)));

  const { error: markError } = await client.rpc("mark_location_requested", { p_orders: orders, p_driver: driver });
  if (markError) console.error("Los mensajes van en la fila, pero no se pudo anotar.", markError);
  return NextResponse.json({ sent: recipients.length });
}
