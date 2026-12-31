import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSite } from "@/lib/deliveries";
import { emailAccount, hasEmail } from "@/lib/email";
import { invoiceName, itemName, money } from "@/lib/orders";
import { changeText, changeTitle, invoiceSummary, invoiceText, mergeChanges, mergePrices, noticeSummary, noticeText, priceMessage, priceSummary, priceText, receiptLink, type Receipt } from "@/lib/receipt";
import { sendReceipt } from "@/lib/receipt-photo";
import { hasWhaticket } from "@/lib/whaticket";
import { queueWhatsApp } from "@/lib/whatsapp-queue";
import type { PriceNews } from "@/lib/winky-news";

type Claimed = { id: string; order_id: string; kind: "confirmed" | "changed" | "invoiced"; whatsapp_at: string | null; email_at: string | null };
type Placed = { source: "web" | "store"; public_token: string; customers: { first_name: string; phone: string | null; profile_id: string | null } };

const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);

function receiptHtml(name: string, summary: string, receipt: Receipt, changes: string[], link: string) {
  const cell = "padding:8px 0;border-bottom:1px solid #e5e5ea";
  const line = (label: string, amount: string, bold = false) => `<tr><td style="padding:5px 0${bold ? ";font-weight:bold" : ""}">${label}</td><td align="right" style="padding:5px 0${bold ? ";font-weight:bold" : ""}">${amount}</td></tr>`;
  const subtotal = receipt.items.reduce((sum, item) => sum + item.quantity * Number(item.unit_price), 0);
  return `<div style="max-width:560px;margin:auto;font-family:Arial,sans-serif;color:#111;line-height:1.5"><h1 style="font-size:22px">Winkel</h1><p>Hola, ${escapeHtml(name)}:</p><p>${escapeHtml(summary)}</p>${changes.length > 3 ? `<ul>${changes.map((change) => `<li>${escapeHtml(change)}</li>`).join("")}</ul>` : ""}<h2 style="font-size:17px">${receipt.invoice_number !== null ? `Factura ${invoiceName(receipt.invoice_number)} · Pedido N.º ${receipt.number}` : `Pre-factura de tu pedido N.º ${receipt.number}`}</h2><table width="100%" cellspacing="0" style="border-collapse:collapse;font-size:14px">${receipt.items.map((item) => `<tr><td style="${cell}">${item.quantity} × ${escapeHtml(itemName(item))}</td><td align="right" style="${cell}">${money(item.quantity * Number(item.unit_price))}</td></tr>`).join("")}</table><table width="100%" style="margin-top:12px;font-size:14px">${line("Subtotal", money(subtotal))}${receipt.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => line(escapeHtml(promotion.name), `−${money(promotion.amount)}`)).join("")}${Number(receipt.discount) ? line("Descuento", `−${money(Number(receipt.discount))}`) : ""}${Number(receipt.coupon_discount ?? 0) ? line(`Cupón ${escapeHtml(receipt.coupon_code ?? "")}`, `−${money(Number(receipt.coupon_discount))}`) : ""}${Number(receipt.points_used ?? 0) ? line("Puntos usados", `−${money(Number(receipt.points_used))}`) : ""}${line("Envío", Number(receipt.shipping_cost) ? money(Number(receipt.shipping_cost)) : "Gratis")}${line("Total", money(Number(receipt.total)), true)}${Number(receipt.paid) ? line("Pagado", money(Number(receipt.paid))) + (Number(receipt.paid) > Number(receipt.total) ? line("A tu favor", money(Number(receipt.paid) - Number(receipt.total)), true) : line("Falta por pagar", money(Number(receipt.total) - Number(receipt.paid)), true)) : ""}</table><p><a href="${link}" style="color:#8f0a1c">Ver la factura</a></p><p>Gracias por comprar en Winkel.</p></div>`;
}

/** Envía las pre-facturas y las facturas pendientes. "client" usa la clave de servicio. */
export async function sendOrderNotices(client: SupabaseClient) {
  const byWhatsApp = hasWhaticket();
  const byEmail = hasEmail();
  if (!byWhatsApp && !byEmail) return { sent: 0, failed: 0 };
  // Si la página de la pre-factura no está publicada, el enlace no serviría.
  const page = await fetch(`${publicSite()}/prefactura/prueba`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!page?.ok) throw new Error("La página de la pre-factura no está publicada.");

  const [{ data, error }, invoices] = await Promise.all([client.rpc("claim_order_notices"), client.rpc("claim_invoice_notices")]);
  if (error) throw error;
  // Falta instalar 20261231020000_invoice_notices.sql.
  if (invoices.error && invoices.error.code !== "PGRST202") console.error("No se pudieron buscar las facturas por enviar.", invoices.error);
  const started = Date.now();
  let sent = 0;
  let failed = 0;
  for (const notice of [...data as Claimed[], ...(invoices.data ?? []) as Claimed[]]) {
    // Antes de que Vercel corte la función: lo que falte sale en unos minutos.
    if (Date.now() - started > 35_000) break;
    const { data: placed, error: orderError } = await client.from("customer_orders").select("source, public_token, customers(first_name, phone, profile_id)").eq("id", notice.order_id).single<Placed>();
    const { data: receiptData, error: receiptError } = placed ? await client.rpc("order_receipt", { p_token: placed.public_token }) : { data: null, error: orderError };
    if (receiptError || !placed) {
      console.error(`No se pudo preparar la pre-factura ${notice.id}.`, receiptError);
      failed += 1;
      continue;
    }
    const receipt = receiptData as Receipt | null;
    const update: Record<string, string> = {};
    let pending = false;
    const isInvoice = notice.kind === "invoiced";
    // El pedido se anuló o volvió a apartado, o la factura se revocó: no hay nada que avisar.
    if (receipt && receipt.status !== "reserved" && (!isInvoice || receipt.invoice_number !== null)) {
      const changes = mergeChanges(receipt.changes.filter((change) => change.notice_id === notice.id));
      const prices = mergePrices((receipt.price_changes ?? []).filter((change) => change.notice_id === notice.id));
      const { first_name: name, phone, profile_id: profile } = placed.customers;
      // Con cambios nunca se dice solo «confirmamos», aunque la primera pre-factura no le haya llegado.
      const kind = changes.length + prices.length > 0 || notice.kind === "invoiced" ? "changed" : notice.kind;
      const summary = isInvoice ? invoiceSummary(receipt) : noticeSummary(kind, receipt, changes, prices);
      const text = isInvoice ? invoiceText(name, receipt, placed.public_token) : noticeText(kind, name, receipt, changes, placed.public_token, prices);
      if (byWhatsApp && phone && !notice.whatsapp_at) {
        const failure = await sendReceipt({ phone, name, body: text, variables: [name, summary, receiptLink(placed.public_token)] }, receipt, { campaign: isInvoice ? "Facturas" : "Prefacturas", template: "order", urgent: true });
        if (!failure) update.whatsapp_at = new Date().toISOString();
        // Sin respuesta no se sabe si salió: no se repite solo, queda el botón de enviarla a mano.
        else if (failure !== "no_answer") pending = true;
      }
      // La factura va por correo solo si hizo el pedido en la página.
      if (byEmail && profile && !notice.email_at && (!isInvoice || placed.source === "web")) {
        try {
          await emailAccount(client, profile, `${isInvoice ? "factura" : "prefactura"}-${notice.id}`,
            isInvoice ? `Tu factura ${invoiceName(receipt.invoice_number!)} de Winkel` : kind === "confirmed" ? `Confirmamos tu pedido N.º ${receipt.number}` : changeTitle(receipt.number, changes, prices),
            text,
            receiptHtml(name, summary, receipt, isInvoice ? [] : [...changes.map(changeText), ...prices.map(priceText)], receiptLink(placed.public_token)));
          update.email_at = new Date().toISOString();
        } catch (cause) {
          pending = true;
          console.error(`No se pudo enviar por correo la pre-factura ${notice.id}.`, cause);
        }
      }
    }
    if (!pending) update.done_at = new Date().toISOString();
    if (pending) failed += 1;
    else sent += 1;
    if (Object.keys(update).length) {
      const { error: saveError } = await client.from("order_notices").update(update).eq("id", notice.id);
      if (saveError) console.error(`No se pudo anotar la pre-factura ${notice.id}.`, saveError);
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
      // Un precio puede tocar a muchos clientes: van en la fila, de uno en uno. Si ya tenía uno esperando, este va después.
      if (await queueWhatsApp(client, [{ kind: "price", order_id: id, phone, name, body: priceMessage(name, number, total, prices), variables: [name, priceSummary(number, total, prices)] }]) === 0) continue;
      sent += 1;
    }
    const { error: doneError } = await client.from("price_changes").update({ done_at: new Date().toISOString() }).in("id", claimed.map((change) => change.id));
    if (doneError) throw doneError;
  }
  return sent;
}
