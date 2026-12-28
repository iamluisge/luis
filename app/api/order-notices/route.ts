import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { offerReturned } from "@/lib/assistant";
import { sendOrderNotices, sendPriceNotices } from "@/lib/order-notices";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Manda las pre-facturas que estén pendientes. La llama la pantalla justo después de confirmar o cambiar
 * un pedido, y la base de datos cada 5 minutos si queda algo por salir; quien la llama no elige a quién se le escribe: eso lo decide la base de datos.
 */
export async function POST(request: Request) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío de pre-facturas." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  // La base de datos no inicia sesión: trae un número de un solo uso que ella misma guardó.
  const ping = request.headers.get("X-Winkel-Ping");
  const token = getAccessToken(request);
  const allowed = ping
    ? /^[0-9a-f-]{36}$/.test(ping) && (await client.rpc("use_notice_ping", { p_ping: ping })).data === true
    : Boolean(token && (await getSupabaseClient(token)?.auth.getUser(token))?.data.user);
  if (!allowed) return NextResponse.json({ error: "Inicia sesión otra vez." }, { status: 401 });
  // Un pedido anulado, un cambio o una devolución pueden traer existencias que alguien esperaba.
  after(() => offerReturned(client).catch((error) => console.error("Winky no pudo avisar de lo que volvió.", error)));
  await sendPriceNotices(client).catch((error) => console.error("No se pudieron avisar los cambios de precio.", error));
  try {
    return NextResponse.json(await sendOrderNotices(client));
  } catch (error) {
    console.error("No se pudieron enviar las pre-facturas.", error);
    return NextResponse.json({ error: "No se pudieron enviar las pre-facturas." }, { status: 500 });
  }
}
