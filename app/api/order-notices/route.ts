import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { offerReturned } from "@/lib/assistant";
import { sendOrderNotices } from "@/lib/order-notices";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * Manda las prefacturas que estén pendientes. La llama la pantalla justo después de confirmar o cambiar
 * un pedido; quien la llama no elige a quién se le escribe: eso lo decide la base de datos.
 */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const { data } = await getSupabaseClient(token)?.auth.getUser(token) ?? { data: null };
  if (!token || !data?.user) return NextResponse.json({ error: "Inicia sesión otra vez." }, { status: 401 });
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ error: "Falta configurar el envío de prefacturas." }, { status: 503 });
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  // Un pedido anulado, un cambio o una devolución pueden traer existencias que alguien esperaba.
  after(() => offerReturned(client).catch((error) => console.error("Winky no pudo avisar de lo que volvió.", error)));
  try {
    return NextResponse.json(await sendOrderNotices(client));
  } catch (error) {
    console.error("No se pudieron enviar las prefacturas.", error);
    return NextResponse.json({ error: "No se pudieron enviar las prefacturas." }, { status: 500 });
  }
}
