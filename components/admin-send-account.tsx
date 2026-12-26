"use client";

import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { formatPhone } from "@/lib/dominican-republic";
import { itemName, money } from "@/lib/orders";
import { accountText, receiptDue, receiptLink, type Receipt } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ServerCart } from "@/lib/use-cart";

type Customer = { id: string; code: string; first_name: string; last_name: string | null; phone: string };
type Account = { customer: Customer; cart: ServerCart | null; token: string; receipt: Receipt | null };

const cleanPhone = (text: string) => text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** El cliente pide su cuenta: con su teléfono sale su apartado y se le envía por WhatsApp. */
export default function AdminSendAccount() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const [phone, setPhone] = useState("");
  const [account, setAccount] = useState<Account | null>(null);
  const [unknown, setUnknown] = useState("");
  const [busy, setBusy] = useState<"search" | "send" | null>(null);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function clear() {
    setAccount(null);
    setUnknown("");
    setSent(false);
    setErrorMessage("");
  }

  async function find(text: string) {
    if (!supabase) return;
    clear();
    const number = cleanPhone(text);
    if (!/^(809|829|849)\d{7}$/.test(number)) return setErrorMessage("Escribe los 10 números del teléfono. Empieza por 809, 829 o 849.");
    setBusy("search");
    try {
      const { data: customer, error } = await supabase.from("customers").select("id, code, first_name, last_name, phone").eq("phone", number).maybeSingle<Customer>();
      if (error) throw error;
      if (!customer) return setUnknown(number);
      const { data: cartData, error: cartError } = await supabase.rpc("get_cart", { p_customer: customer.id });
      if (cartError) throw cartError;
      const cart = cartData as ServerCart | null;
      if (!cart) return setAccount({ customer, cart, token: "", receipt: null });
      const { data: placed, error: placedError } = await supabase.from("customer_orders").select("public_token").eq("id", cart.id).single<{ public_token: string }>();
      if (placedError) throw placedError;
      const { data: receipt, error: receiptError } = await supabase.rpc("order_receipt", { p_token: placed.public_token });
      if (receiptError) throw receiptError;
      setAccount({ customer, cart, token: placed.public_token, receipt: receipt as Receipt | null });
    } catch (error) {
      console.error("No se pudo buscar la cuenta.", error);
      setErrorMessage("No se pudo buscar la cuenta. Inténtalo otra vez.");
    } finally {
      setBusy(null);
    }
  }

  // Desde Pedidos se abre con ?telefono=.
  const findRef = useRef(find);
  findRef.current = find;
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("telefono");
    if (!canUse || !asked) return;
    window.history.replaceState(null, "", window.location.pathname);
    setPhone(asked);
    void findRef.current(asked);
  }, [canUse]);

  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  async function send() {
    if (!supabase || !account?.cart) return;
    setBusy("send");
    setErrorMessage("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/order-account", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ order: account.cart.id, total: Number(account.cart.total) }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setSent(true);
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudo enviar la cuenta. Inténtalo otra vez.");
    }
    setBusy(null);
  }

  const { customer, cart, receipt, token } = account ?? {};
  const name = customer && [customer.first_name, customer.last_name].filter(Boolean).join(" ");
  return (
    <>
      <div className="staff-heading"><div><h1>Enviar cuenta</h1><p className="staff-lead">Cuando un cliente pida su cuenta, escribe su teléfono y envíale la factura de su apartado por WhatsApp.</p></div></div>
      <section className="staff-card">
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void find(phone); }}>
          <label className="staff-field">Teléfono del cliente<input type="tel" inputMode="tel" autoFocus required autoComplete="off" placeholder="809-555-1234" value={phone} onChange={(event) => { setPhone(event.target.value); clear(); }} /></label>
          <button className="staff-button" type="submit" disabled={busy !== null}>{busy === "search" ? "Buscando…" : "Buscar apartado"}</button>
        </form>
      </section>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {unknown && <p className="staff-card" role="status">Ningún cliente tiene el teléfono {formatPhone(unknown)}. Revísalo o búscalo por su nombre en <Link href="/admin/clientes">Clientes</Link>.</p>}
      {customer && !cart && <p className="staff-card" role="status"><strong>{name}</strong> no tiene ningún apartado abierto.</p>}
      {customer && cart && (
        <section className="staff-card">
          <h2>Apartado N.º {cart.number}</h2>
          <p><strong>{name}</strong> · {customer.code}<br />{formatPhone(customer.phone)}</p>
          <ul className="staff-list">
            {cart.items.map((item) => <li key={item.variant_id}><span>{itemName(item)}</span><span>{item.quantity.toLocaleString("es-DO")} × {money(Number(item.unit_price))}</span></li>)}
          </ul>
          {!receipt ? <p className="staff-error" role="alert">Falta un paso para poder enviar cuentas: administración debe ejecutar en Supabase el archivo supabase/migrations/20261226220000_reserved_receipt.sql.</p> : (
            <>
              <dl className="order-totals">
                {Number(receipt.discount) > 0 && <div><dt>Descuento</dt><dd>−{money(Number(receipt.discount))}</dd></div>}
                {receipt.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => <div key={promotion.id}><dt>{promotion.name}</dt><dd>−{money(promotion.amount)}</dd></div>)}
                <div><dt>Envío</dt><dd>{money(Number(receipt.shipping_cost))}</dd></div>
                <div className="is-total"><dt>Total</dt><dd>{money(Number(receipt.total))}</dd></div>
                {Number(receipt.paid) > 0 && <div><dt>Abonado</dt><dd className="is-paid">−{money(Number(receipt.paid))}</dd></div>}
                {Number(receipt.credit) > 0 && <div><dt>Saldo a favor</dt><dd className="is-paid">−{money(Number(receipt.credit))}</dd></div>}
                {receiptDue(receipt) !== Number(receipt.total) && <div className="is-total"><dt>Debe</dt><dd>{money(receiptDue(receipt))}</dd></div>}
              </dl>
              {sent && <p role="status"><strong>✓ Cuenta enviada por WhatsApp al {formatPhone(customer.phone)}.</strong></p>}
              <div className="staff-form-buttons">
                <button className={`staff-button${sent ? " is-light" : ""}`} type="button" disabled={busy !== null} onClick={() => void send()}>{busy === "send" ? "Enviando…" : sent ? "Enviar otra vez" : "Enviar factura al cliente"}</button>
                <a className="staff-button is-light" href={`https://wa.me/1${customer.phone}?text=${encodeURIComponent(accountText(customer.first_name, receipt, token!))}`} target="_blank" rel="noreferrer">Enviar desde mi WhatsApp</a>
                <a className="staff-button is-light" href={receiptLink(token!)} target="_blank" rel="noreferrer">Ver factura</a>
              </div>
            </>
          )}
        </section>
      )}
    </>
  );
}
