import { NextResponse } from "next/server";
import { publicSite } from "@/lib/deliveries";
import { accountSummary, accountText, receiptLink, type Receipt } from "@/lib/receipt";
import { receiptPhotoKey } from "@/lib/receipt-photo";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

type Reserved = { customer_id: string; public_token: string; customers: { first_name: string; phone: string | null } };

/**
 * Envía por WhaTicket la cuenta de un apartado cuando el cliente la pide. Sale siempre al teléfono
 * registrado del cliente, y la base de datos decide quién puede ver el apartado.
 */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  if (!client) return jsonError("Inicia sesión otra vez.", 401);
  const body = await request.json().catch(() => null) as { order?: unknown; total?: unknown } | null;
  if (typeof body?.order !== "string" || !/^[0-9a-f-]{36}$/i.test(body.order) || typeof body.total !== "number") return jsonError("Elige el apartado.", 400);
  if (!hasWhaticket()) return jsonError(sendFailures.not_configured.message, sendFailures.not_configured.status);

  const { data: placed, error } = await client.from("customer_orders").select("customer_id, public_token, customers(first_name, phone)")
    .eq("id", body.order).eq("status", "reserved").maybeSingle<Reserved>();
  if (error) {
    console.error("No se pudo cargar el apartado.", error);
    return jsonError("No se pudo cargar el apartado. Inténtalo otra vez.", 500);
  }
  if (!placed) return jsonError("Ese apartado ya no está abierto. Busca al cliente otra vez.", 409);
  if (!placed.customers.phone) return jsonError("El cliente no tiene teléfono registrado.", 400);

  // "get_cart" pone los precios al día, elimina el apartado si venció y solo deja pasar a administración y vendedoras.
  const { data: cart, error: cartError } = await client.rpc("get_cart", { p_customer: placed.customer_id });
  if (cartError) {
    console.error("No se pudo poner al día el apartado.", cartError);
    return cartError.code === "42501" ? jsonError("Tu puesto no puede enviar cuentas.", 403) : jsonError("No se pudo cargar el apartado. Inténtalo otra vez.", 500);
  }
  const current = cart as { id: string; total: number } | null;
  if (current?.id !== body.order) return jsonError("Ese apartado venció o cambió. Busca al cliente otra vez.", 409);
  if (Number(current.total) !== body.total) return jsonError("El total del apartado cambió. Busca al cliente otra vez y revísalo antes de enviarlo.", 409);

  const { data, error: receiptError } = await client.rpc("order_receipt", { p_token: placed.public_token });
  if (receiptError) console.error("No se pudo preparar la cuenta.", receiptError);
  const receipt = data as Receipt | null;
  if (receipt && receipt.located === undefined) return jsonError("El cliente no podría confirmar su pedido todavía: administración debe ejecutar en Supabase el archivo 20261226240000_receipt_details.sql. No se envió ningún mensaje.", 503);
  // El cliente abre el enlace en la página pública: tiene que funcionar allí.
  const page = receipt && await fetch(`${publicSite()}/prefactura/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!receipt || !page || !page.ok) return jsonError("El cliente no podría abrir su cuenta todavía. No se envió ningún mensaje.", 503);

  const { first_name: name, phone } = placed.customers;
  const failure = await sendWhatsApp(
    [{ phone, name, body: accountText(name, receipt, placed.public_token), variables: [name, accountSummary(receipt), receiptLink(placed.public_token)], photo: await receiptPhotoKey(receipt) }],
    { campaign: "Cuentas de apartados", template: "order", urgent: true },
  );
  if (failure) return jsonError(sendFailures[failure].message, sendFailures[failure].status);
  return NextResponse.json({ sent: 1 });
}
