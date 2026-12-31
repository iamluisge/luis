import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSite } from "@/lib/deliveries";
import { emailAccount, hasEmail, type EmailFile } from "@/lib/email";
import { receiptEmail } from "@/lib/email-look";
import { invoicePhotos } from "@/lib/invoice-photo";
import { invoiceName } from "@/lib/orders";
import { changeTitle, invoiceChanges, invoiceSummary, invoiceText, mergeChanges, mergePrices, noticeSummary, noticeText, priceMessage, priceSummary, receiptLink, type Receipt } from "@/lib/receipt";
import { sendReceipt } from "@/lib/receipt-photo";
import { hasWhaticket } from "@/lib/whaticket";
import { queueWhatsApp } from "@/lib/whatsapp-queue";
import type { PriceNews } from "@/lib/winky-news";

type Claimed = { id: string; order_id: string; kind: "confirmed" | "changed" | "invoiced"; whatsapp_at: string | null; email_at: string | null };
type Placed = { source: "web" | "store"; public_token: string; customers: { first_name: string; phone: string | null; profile_id: string | null } };

/** La factura como imagen, para guardarla o imprimirla. Si no se puede dibujar, el correo sale sin ella. */
async function invoiceFiles(receipt: Receipt): Promise<EmailFile[]> {
  try {
    const photos = await invoicePhotos(receipt);
    return photos.map((photo, index) => ({ filename: `Factura-Winkel-${invoiceName(receipt.invoice_number!)}${photos.length > 1 ? `-${index + 1}` : ""}.png`, content: Buffer.from(photo).toString("base64") }));
  } catch (cause) {
    console.error("El correo de la factura sale sin su imagen.", cause);
    return [];
  }
}

/** Envía las pre-facturas y las facturas pendientes. "client" usa la clave de servicio. "askedPlace": el pedido al que Winky ya le mandó el enlace de la ubicación. */
export async function sendOrderNotices(client: SupabaseClient, askedPlace?: string) {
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
      const written = receipt.changes.filter((change) => change.notice_id === notice.id);
      const changes = mergeChanges(written);
      const prices = mergePrices((receipt.price_changes ?? []).filter((change) => change.notice_id === notice.id));
      const { first_name: name, phone, profile_id: profile } = placed.customers;
      // Se quitó y se volvió a poner antes de avisar: quedó igual, y no hay nada que contar.
      if (notice.kind === "changed" && written.length > 0 && changes.length + prices.length === 0) {
        const { error: saveError } = await client.from("order_notices").update({ done_at: new Date().toISOString() }).eq("id", notice.id);
        if (saveError) console.error(`No se pudo anotar la pre-factura ${notice.id}.`, saveError);
        continue;
      }
      // Con cambios nunca se dice solo «confirmamos», aunque la primera pre-factura no le haya llegado.
      const kind = changes.length + prices.length > 0 || notice.kind === "invoiced" ? "changed" : notice.kind;
      const summary = isInvoice ? invoiceSummary(receipt) : noticeSummary(kind, receipt, changes, prices);
      const text = isInvoice ? `${invoiceText(name, receipt, placed.public_token)}${invoiceChanges(changes, prices)}` : noticeText(kind, name, notice.order_id === askedPlace ? { ...receipt, located: undefined } : receipt, changes, placed.public_token, prices);
      if (byWhatsApp && phone && !notice.whatsapp_at) {
        const failure = await sendReceipt({ phone, name, body: text, variables: [name, summary, receiptLink(placed.public_token)] }, receipt, { campaign: isInvoice ? "Facturas" : "Prefacturas", template: "order", urgent: true });
        if (!failure) update.whatsapp_at = new Date().toISOString();
        // Sin respuesta no se sabe si salió: no se repite solo, queda el botón de enviarla a mano.
        else if (failure !== "no_answer") pending = true;
      }
      // La factura va por correo solo si hizo el pedido en la página.
      if (byEmail && profile && !notice.email_at && (!isInvoice || placed.source === "web")) {
        try {
          const title = isInvoice ? `Tu factura ${invoiceName(receipt.invoice_number!)} de Winkel` : kind === "confirmed" ? `Confirmamos tu pedido N.º ${receipt.number}` : changeTitle(receipt.number, changes, prices);
          const files = isInvoice ? await invoiceFiles(receipt) : [];
          await emailAccount(client, profile, `${isInvoice ? "factura" : "prefactura"}-${notice.id}`,
            title, text,
            receiptEmail({
              name, title, receipt,
              // Lo que cambió va en su propio cuadro: el saludo no lo repite.
              summary: !isInvoice && kind === "changed" ? `${title}. Así queda tu pre-factura.` : summary,
              // La factura es la cuenta final: lleva todo lo que se le quitó al pedido, aunque ya se le hubiera avisado.
              changes: isInvoice ? mergeChanges(receipt.changes) : changes, prices: isInvoice ? mergePrices(receipt.price_changes ?? []) : prices,
              link: receiptLink(placed.public_token), attached: files.length > 0,
            }), files);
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
