"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { longDay } from "@/lib/calendar";
import { invoiceName, itemName, money, shortDate } from "@/lib/orders";
import { changeText, mergeChanges, receiptDue, type Receipt } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** La prefactura que el cliente abre desde WhatsApp o su correo; al entregarse, su factura. */
export default function OrderReceipt({ token }: { token: string }) {
  const [receipt, setReceipt] = useState<Receipt | null | "failed">();

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return setReceipt(null);
    if (!supabase) return setReceipt("failed");
    void supabase.rpc("order_receipt", { p_token: token }).then(({ data, error }) => {
      if (error) console.error("No se pudo abrir la prefactura.", error);
      setReceipt(error ? "failed" : data as Receipt | null);
    });
  }, [token]);

  if (!receipt || receipt === "failed") {
    return (
      <main className="receipt">
        {receipt === undefined ? <p role="status">Cargando…</p> : receipt === null
          ? <><h1>Esta prefactura ya no está activa</h1><p>El pedido se canceló o se está cambiando. Si tienes dudas, escríbenos por WhatsApp.</p></>
          : <><h1>No se pudo abrir</h1><p>Comprueba tu conexión e inténtalo otra vez.</p><button className="staff-button" type="button" onClick={() => window.location.reload()}>Reintentar</button></>}
      </main>
    );
  }
  const subtotal = receipt.items.reduce((sum, item) => sum + Math.round(item.quantity * Number(item.unit_price) * 100), 0) / 100;
  const due = receiptDue(receipt);
  const reserved = receipt.status === "reserved";
  const closed = receipt.invoice_number !== null;
  const changes = reserved ? [] : mergeChanges(receipt.changes);
  return (
    <main className="receipt">
      <header><Image src="/winkel-logo.png" alt="Winkel" width={875} height={575} priority /><div><h1>{closed ? `Factura ${invoiceName(receipt.invoice_number!)}` : reserved ? "Cuenta de tu apartado" : "Prefactura"}</h1><p>{reserved ? "Apartado" : "Pedido"} N.º {receipt.number}<br />{shortDate(receipt.date)}</p></div></header>
      <p><strong>{receipt.customer}</strong><br />{receipt.code}</p>
      {!closed && !reserved && receipt.delivery_date && <p>Fecha aproximada de entrega: <strong>{longDay(receipt.delivery_date)}</strong></p>}
      {changes.length > 0 && <section className="receipt-changes"><strong>Este pedido tuvo cambios</strong><ul>{changes.map((change) => <li key={itemName(change)}>{changeText(change)}</li>)}</ul></section>}
      <table>
        <thead><tr><th>Artículo</th><th>Cant.</th><th>Precio</th><th>Importe</th></tr></thead>
        <tbody>{receipt.items.map((item) => <tr key={itemName(item)}><td>{item.product_name}{item.option_name && <small>{item.option_name}</small>}</td><td>{item.quantity}</td><td>{money(Number(item.unit_price))}</td><td>{money(item.quantity * Number(item.unit_price))}</td></tr>)}</tbody>
      </table>
      <dl className="order-totals">
        <div><dt>Subtotal · {receipt.units} {receipt.units === 1 ? "artículo" : "artículos"}</dt><dd>{money(subtotal)}</dd></div>
        {receipt.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => <div key={promotion.id}><dt>{promotion.name}</dt><dd>−{money(promotion.amount)}</dd></div>)}
        {Number(receipt.discount) > 0 && <div><dt>Descuento</dt><dd>−{money(Number(receipt.discount))}</dd></div>}
        {/* En un apartado, cero también puede ser que falte la tarifa de su zona: no se promete gratis. */}
        {(!reserved || Number(receipt.shipping_cost) > 0) && <div><dt>Envío</dt><dd>{Number(receipt.shipping_cost) > 0 ? money(Number(receipt.shipping_cost)) : "Gratis"}</dd></div>}
        <div className="is-total"><dt>Total</dt><dd>{money(Number(receipt.total))}</dd></div>
        {!closed && Number(receipt.paid) > 0 && <div><dt>Pagado</dt><dd>−{money(Number(receipt.paid))}</dd></div>}
        {reserved && Number(receipt.credit) > 0 && <div><dt>Saldo a favor</dt><dd>−{money(Number(receipt.credit))}</dd></div>}
        {!closed && due !== Number(receipt.total) && <div className="is-total"><dt>Falta por pagar</dt><dd>{money(due)}</dd></div>}
      </dl>
      {reserved && <small>Tu apartado sigue abierto: el total puede cambiar si agregas o quitas artículos.</small>}
      {!closed && <small>Es un detalle de tu pedido, no un comprobante fiscal. Recibirás tu factura al entregártelo.</small>}
      <button className="staff-button is-light" type="button" onClick={() => window.print()}>Imprimir o guardar</button>
    </main>
  );
}
