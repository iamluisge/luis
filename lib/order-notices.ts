import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSite } from "@/lib/deliveries";
import { emailAccount, hasEmail } from "@/lib/email";
import { itemName, money } from "@/lib/orders";
import { changeText, changeTitle, mergeChanges, mergePrices, noticeSummary, noticeText, priceMessage, priceSummary, priceText, receiptLink, type Receipt } from "@/lib/receipt";
import { receiptPhotoKey } from "@/lib/receipt-photo";
import { hasWhaticket, sendWhatsApp } from "@/lib/whaticket";
import type { PriceNews } from "@/lib/winky-news";

type Claimed = { id: string; order_id: string; kind: "confirmed" | "changed"; whatsapp_at: string | null; email_at: string | null };
type Placed = { public_token: string; customers: { first_name: string; phone: string | null; profile_id: string | null } };

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

function receiptHtml(name: string, summary: string, receipt: Receipt, changes: string[], link: string) {
  const cell = "padding:8px 0;border-bottom:1px solid #e5e5ea";
  const line = (label: string, amount: string, bold = false) => `<tr><td style="padding:5px 0${bold ? ";font-weight:bold" : ""}">${label}</td><td align="right" style="padding:5px 0${bold ? ";font-weight:bold" : ""}">${amount}</td></tr>`;
  const subtotal = receipt.items.reduce((sum, item) => sum + item.quantity * Number(item.unit_price), 0);
  return `<div style="max-width:560px;margin:auto;font-family:Arial,sans-serif;color:#111;line-height:1.5"><h1 style="font-size:22px">Winkel</h1><p>Hola, ${escapeHtml(name)}:</p><p>${escapeHtml(summary)}</p>${changes.length > 3 ? `<ul>${changes.map((change) => `<li>${escapeHtml(change)}</li>`).join("")}</ul>` : ""}<h2 style="font-size:17px">Factura de tu pedido N.º ${receipt.number}</h2><table width="100%" cellspacing="0" style="border-collapse:collapse;font-size:14px">${receipt.items.map((item) => `<tr><td style="${cell}">${item.quantity} × ${escapeHtml(itemName(item))}</td><td align="right" style="${cell}">${money(item.quantity * Number(item.unit_price))}</td></tr>`).join("")}</table><table width="100%" style="margin-top:12px;font-size:14px">${line("Subtotal", money(subtotal))}${receipt.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => line(escapeHtml(promotion.name), `−${money(promotion.amount)}`)).join("")}${Number(receipt.discount) ? line("Descuento", `−${money(Number(receipt.discount))}`) : ""}${Number(receipt.coupon_discount ?? 0) ? line(`Cupón ${escapeHtml(receipt.coupon_code ?? "")}`, `−${money(Number(receipt.coupon_discount))}`) : ""}${Number(receipt.points_used ?? 0) ? line("Puntos usados", `−${money(Number(receipt.points_used))}`) : ""}${line("Envío", Number(receipt.shipping_cost) ? money(Number(receipt.shipping_cost)) : "Gratis")}${line("Total", money(Number(receipt.total)), true)}${Number(receipt.paid) ? line("Pagado", money(Number(receipt.paid))) + (Number(receipt.paid) > Number(receipt.total) ? line("A tu favor", money(Number(receipt.paid) - Number(receipt.total)), true) : line("Falta por pagar", money(Number(receipt.total) - Number(receipt.paid)), true)) : ""}</table><p><a href="${link}" style="color:#8f0a1c">Ver la factura</a></p><p>Gracias por comprar en Winkel.</p></div>`;
}

/** Envía las prefacturas pendientes. "client" usa la clave de servicio. */
export async function sendOrderNotices(client: SupabaseClient) {
  const byWhatsApp = hasWhaticket();
  const byEmail = hasEmail();
  if (!byWhatsApp && !byEmail) return { sent: 0, failed: 0 };
  // Si la página de la prefactura no está publicada, el enlace no serviría.
  const page = await fetch(`${publicSite()}/prefactura/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!page?.ok) throw new Error("La página de la prefactura no está publicada.");

  const { data, error } = await client.rpc("claim_order_notices");
  if (error) throw error;
  let sent = 0;
  let failed = 0;
  for (const notice of data as Claimed[]) {
    const { data: placed, error: orderError } = await client.from("customer_orders").select("public_token, customers(first_name, phone, profile_id)").eq("id", notice.order_id).single<Placed>();
    const { data: receiptData, error: receiptError } = placed ? await client.rpc("order_receipt", { p_token: placed.public_token }) : { data: null, error: orderError };
    if (receiptError || !placed) {
      console.error(`No se pudo preparar la prefactura ${notice.id}.`, receiptError);
      failed += 1;
      continue;
    }
    const receipt = receiptData as Receipt | null;
    const update: Record<string, string> = {};
    let pending = false;
    // El pedido se anuló o volvió a apartado: no hay nada que avisar.
    if (receipt && receipt.status !== "reserved") {
      const changes = mergeChanges(receipt.changes.filter((change) => change.notice_id === notice.id));
      const prices = mergePrices((receipt.price_changes ?? []).filter((change) => change.notice_id === notice.id));
      const { first_name: name, phone, profile_id: profile } = placed.customers;
      // Con cambios nunca se dice solo «confirmamos», aunque la primera prefactura no le haya llegado.
      const kind = changes.length + prices.length > 0 ? "changed" : notice.kind;
      const summary = noticeSummary(kind, receipt, changes, prices);
      const text = noticeText(kind, name, receipt, changes, placed.public_token, prices);
      if (byWhatsApp && phone && !notice.whatsapp_at) {
        const failure = await sendWhatsApp([{ phone, name, body: text, variables: [name, summary, receiptLink(placed.public_token)], photo: await receiptPhotoKey(receipt) }], { campaign: "Prefacturas", template: "order", urgent: true });
        if (!failure) update.whatsapp_at = new Date().toISOString();
        // Sin respuesta no se sabe si salió: no se repite solo, queda el botón de enviarla a mano.
        else if (failure !== "no_answer") pending = true;
      }
      if (byEmail && profile && !notice.email_at) {
        try {
          await emailAccount(client, profile, `prefactura-${notice.id}`,
            kind === "confirmed" ? `Confirmamos tu pedido N.º ${receipt.number}` : changeTitle(receipt.number, changes, prices),
            text,
            receiptHtml(name, summary, receipt, [...changes.map(changeText), ...prices.map(priceText)], receiptLink(placed.public_token)));
          update.email_at = new Date().toISOString();
        } catch (cause) {
          pending = true;
          console.error(`No se pudo enviar por correo la prefactura ${notice.id}.`, cause);
        }
      }
    }
    if (!pending) update.done_at = new Date().toISOString();
    if (pending) failed += 1;
    else sent += 1;
    if (Object.keys(update).length) {
      const { error: saveError } = await client.from("order_notices").update(update).eq("id", notice.id);
      if (saveError) console.error(`No se pudo anotar la prefactura ${notice.id}.`, saveError);
    }
  }
  return { sent, failed };
}

type Reserved = { id: string; number: number; total: number; customers: { first_name: string; phone: string | null } };

/** Avisa por WhatsApp a quien tiene un apartado con un precio que cambió: el de antes y el de ahora, sin factura. */
export async function sendPriceNotices(client: SupabaseClient) {
  if (!hasWhaticket()) return 0;
  const { data, error } = await client.rpc("claim_price_changes");
  if (error) {
    // Falta instalar 20261227110000_price_and_removal_notices.sql.
    if (error.code === "PGRST202") return 0;
    throw error;
  }
  const byOrder = new Map<string, PriceNews[]>();
  for (const change of data as (PriceNews & { order_id: string })[]) byOrder.set(change.order_id, [...byOrder.get(change.order_id) ?? [], change]);
  if (byOrder.size === 0) return 0;
  const { data: orders, error: ordersError } = await client.from("customer_orders").select("id, number, total, customers(first_name, phone)").in("id", [...byOrder.keys()]).returns<Reserved[]>();
  if (ordersError) throw ordersError;
  let sent = 0;
  for (const { id, number, total, customers: { first_name: name, phone } } of orders) {
    const claimed = byOrder.get(id)!;
    const prices = mergePrices(claimed);
    if (phone && prices.length > 0) {
      const failure = await sendWhatsApp([{ phone, name, body: priceMessage(name, number, total, prices), variables: [name, priceSummary(number, total, prices)] }], { campaign: "Cambios de precio", template: "price", urgent: true });
      // Sin respuesta no se sabe si salió: no se repite. Rechazado, se intenta otra vez en unos minutos.
      if (failure && failure !== "no_answer") continue;
      if (!failure) sent += 1;
    }
    const { error: doneError } = await client.from("price_changes").update({ done_at: new Date().toISOString() }).in("id", claimed.map((change) => change.id));
    if (doneError) throw doneError;
  }
  return sent;
}
