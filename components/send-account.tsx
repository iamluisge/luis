"use client";

import { useEffect, useState } from "react";
import ItemPhoto from "@/components/item-photo";
import { reportBackground } from "@/lib/background-error";
import { formatPhone } from "@/lib/dominican-republic";
import { customerName, itemName, money, type Order } from "@/lib/orders";
import { receiptDue, receiptLink, type Receipt } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ServerCart } from "@/lib/use-cart";

/** Desde Pedidos: enseña la cuenta de un apartado con los precios al día y la envía por WhatsApp. */
export default function SendAccount({ order, onClose }: { order: Order; onClose: () => void }) {
  const [account, setAccount] = useState<{ cart: ServerCart; receipt: Receipt | null } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const phone = order.customers.phone ? formatPhone(order.customers.phone) : "";

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    void (async () => {
      // "get_cart" pone los precios al día y elimina el apartado si ya venció.
      const { data, error } = await supabase.rpc("get_cart", { p_customer: order.customer_id });
      const cart = data as ServerCart | null;
      if (!error && cart?.id !== order.id) {
        if (active) setErrorMessage("Este apartado ya no está abierto.");
        return;
      }
      const { data: receipt, error: receiptError } = error ? { data: null, error } : await supabase.rpc("order_receipt", { p_token: order.public_token });
      if (receiptError) reportBackground("No se pudo cargar la cuenta.", receiptError);
      if (!active) return;
      if (receiptError) setErrorMessage("No se pudo cargar la cuenta. Cierra e inténtalo otra vez.");
      else setAccount({ cart: cart!, receipt: receipt as Receipt | null });
    })();
    return () => { active = false; };
  }, [order.customer_id, order.id, order.public_token]);

  async function send() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !account) return;
    setBusy(true);
    setSent(false);
    setErrorMessage("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/order-account", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ order: order.id, total: Number(account.cart.total) }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setSent(true);
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudo enviar la cuenta. Inténtalo otra vez.");
    }
    setBusy(false);
  }

  // Sin ese archivo en Supabase el cliente no podría confirmar.
  const ready = account?.receipt?.located !== undefined;
  const receipt = ready ? account?.receipt : null;
  return (
    <div className="staff-dialog">
      <div role="dialog" aria-modal="true" aria-labelledby="account-title">
        <h2 id="account-title">Cuenta del apartado N.º {order.number}</h2>
        <p><strong>{customerName(order)}</strong> · {order.customers.code}<br />{phone}</p>
        {!account && !errorMessage && <p>Cargando…</p>}
        {account && (
          <ul className="staff-list">
            {account.cart.items.map((item) => <li key={item.variant_id}><span><ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto></span><span>{item.quantity.toLocaleString("es-DO")} × {money(Number(item.unit_price))}</span></li>)}
          </ul>
        )}
        {account && !receipt && <p className="staff-error" role="alert">Falta un paso para poder enviar cuentas: administración debe ejecutar en Supabase el archivo supabase/migrations/20261226240000_receipt_details.sql.</p>}
        {receipt && (
          <dl className="order-totals">
            {receipt.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => <div key={promotion.id}><dt>{promotion.name}</dt><dd>−{money(promotion.amount)}</dd></div>)}
            {Number(receipt.discount) > 0 && <div><dt>Descuento</dt><dd>−{money(Number(receipt.discount))}</dd></div>}
            {Number(receipt.coupon_discount ?? 0) > 0 && <div><dt>Cupón {receipt.coupon_code}</dt><dd>−{money(Number(receipt.coupon_discount))}</dd></div>}
            {Number(receipt.points_used ?? 0) > 0 && <div><dt>Winky puntos usados</dt><dd>−{money(Number(receipt.points_used))}</dd></div>}
            <div><dt>Envío</dt><dd>{money(Number(receipt.shipping_cost))}</dd></div>
            <div className="is-total"><dt>Total</dt><dd>{money(Number(receipt.total))}</dd></div>
            {Number(receipt.paid) > 0 && <div><dt>Abonado</dt><dd className="is-paid">−{money(Number(receipt.paid))}</dd></div>}
            {Number(receipt.credit) > 0 && <div><dt>Saldo a favor</dt><dd className="is-paid">−{money(Number(receipt.credit))}</dd></div>}
            {receiptDue(receipt) !== Number(receipt.total) && <div className="is-total"><dt>Debe</dt><dd>{money(receiptDue(receipt))}</dd></div>}
          </dl>
        )}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {sent && <p role="status"><strong>✓ Cuenta enviada por WhatsApp al {phone}.</strong> Cuando el cliente la confirme, el pedido pasará solo a Confirmados.</p>}
        <div className="staff-form-buttons">
          {receipt && <button className={`staff-button${sent ? " is-light" : ""}`} type="button" disabled={busy} onClick={() => void send()}>{busy ? "Enviando…" : sent ? "Enviar otra vez" : "Enviar por WhatsApp"}</button>}
          {receipt && <a className="staff-button is-light" href={receiptLink(order.public_token)} target="_blank" rel="noreferrer">Ver factura</a>}
          <button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={onClose}>Cerrar</button>
        </div>
      </div>
    </div>
  );
}
