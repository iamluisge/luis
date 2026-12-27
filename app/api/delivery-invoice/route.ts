import { NextResponse } from "next/server";
import { publicSite } from "@/lib/deliveries";
import { invoiceSummary, invoiceText, receiptLink, type Receipt } from "@/lib/receipt";
import { receiptPhotoKey } from "@/lib/receipt-photo";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const jsonError = (message: string, status: number) => NextResponse.json({ error: message }, { status });

/** El delivery le manda al cliente la factura de un pedido que lleva o que ya entregó. Sale siempre al teléfono registrado. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  if (!client) return jsonError("Inicia sesión otra vez.", 401);
  const body = await request.json().catch(() => null) as { order?: unknown } | null;
  if (typeof body?.order !== "string" || !/^[0-9a-f-]{36}$/i.test(body.order)) return jsonError("Elige el pedido.", 400);
  if (!hasWhaticket()) return jsonError("Falta conectar WhatsApp: avisa a administración.", 503);

  // La base de datos decide si este pedido es suyo.
  const { data, error } = await client.rpc("invoice_recipient", { p_order: body.order });
  if (error) {
    console.error("No se pudo cargar el pedido.", error);
    return error.code === "42501" ? jsonError("Tu puesto no puede enviar facturas.", 403) : jsonError("No se pudo cargar el pedido. Inténtalo otra vez.", 500);
  }
  const recipient = data as { token: string; name: string; phone: string | null } | null;
  if (!recipient) return jsonError("Ese pedido cambió. Pulsa Actualizar.", 409);
  if (!recipient.phone) return jsonError("El cliente no tiene teléfono registrado.", 400);

  const { data: receiptData, error: receiptError } = await client.rpc("order_receipt", { p_token: recipient.token });
  if (receiptError) console.error("No se pudo preparar la factura.", receiptError);
  const receipt = receiptData as Receipt | null;
  const page = receipt && await fetch(`${publicSite()}/prefactura/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!receipt || !page || !page.ok) return jsonError("No se pudo preparar la factura. No se envió ningún mensaje.", 503);

  const { name, phone } = recipient;
  const failure = await sendWhatsApp(
    [{ phone, name, body: invoiceText(name, receipt, recipient.token), variables: [name, invoiceSummary(receipt), receiptLink(recipient.token)], photo: await receiptPhotoKey(receipt) }],
    { campaign: "Facturas del delivery", template: "order", urgent: true },
  );
  if (failure) return jsonError(sendFailures[failure].message, sendFailures[failure].status);
  return NextResponse.json({ sent: 1 });
}
