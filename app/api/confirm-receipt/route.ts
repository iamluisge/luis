import { createClient } from "@supabase/supabase-js";
import { after, NextResponse } from "next/server";
import { sendOrderNotices } from "@/lib/order-notices";
import { getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

/**
 * El cliente confirma su apartado desde el enlace de la pre-factura, sin iniciar sesión: el enlace es su
 * permiso, y la base de datos comprueba que el pedido siga igual a como lo vio.
 */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { token?: unknown; total?: unknown } | null;
  if (typeof body?.token !== "string" || !/^[0-9a-f-]{36}$/i.test(body.token) || typeof body.total !== "number") return NextResponse.json({ result: "closed" }, { status: 400 });
  const client = getSupabaseClient();
  if (!client) return NextResponse.json({ result: "failed" }, { status: 503 });
  const { data: result, error } = await client.rpc("confirm_receipt", { p_token: body.token, p_total: body.total });
  if (error) {
    console.error("No se pudo confirmar el apartado.", error);
    return NextResponse.json({ result: "failed" }, { status: 500 });
  }
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  // El aviso de pedido confirmado sale después de responder. Si falla, lo repite la tarea de cada mañana.
  if (result === "confirmed" && url && serviceKey) {
    after(() => sendOrderNotices(createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }))
      .catch((cause) => console.error("No se pudo enviar la pre-factura confirmada.", cause)));
  }
  return NextResponse.json({ result });
}
