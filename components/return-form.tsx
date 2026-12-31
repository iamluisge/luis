"use client";

import { useState, type FormEvent } from "react";
import { reportBackground } from "@/lib/background-error";
import type { Translate } from "@/lib/i18n";
import { invoiceName, itemName, shortDate } from "@/lib/orders";
import { returnDays, returnKinds, type ReturnableInvoice } from "@/lib/returns";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/**
 * Pedir un cambio o una devolución. Se escribe el número de la factura y salen sus
 * artículos. La base de datos solo le enseña a cada cliente las suyas.
 */
export default function ReturnForm({ isCustomer = false, customerId, onSaved, t }: { /** Lo pide el cliente en la web. */ isCustomer?: boolean; customerId?: string; onSaved: (number: number) => void; t: Translate }) {
  const [text, setText] = useState("");
  const [invoice, setInvoice] = useState<ReturnableInvoice | null>(null);
  const [kind, setKind] = useState<keyof typeof returnKinds>("change");
  const [quantities, setQuantities] = useState<Record<string, number>>({});
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function choose(next: ReturnableInvoice | null) {
    setInvoice(next);
    setQuantities({});
    setErrorMessage("");
  }

  async function find() {
    const number = Number(text.replace(/\D/g, ""));
    if (!number) return;
    setBusy(true);
    choose(null);
    const { data, error } = await getSupabaseBrowserClient()!.rpc("returnable_invoice", { p_invoice: number });
    setBusy(false);
    const next = data as ReturnableInvoice | null;
    if (error) {
      reportBackground("No se pudo buscar la factura.", error);
      setErrorMessage(t("No se pudo buscar la factura. Inténtalo otra vez."));
    } else if (!next) setErrorMessage(t(isCustomer ? "No encontramos una factura entregada tuya con ese número." : "No existe una factura entregada con ese número."));
    else if (customerId && next.customer_id !== customerId) setErrorMessage(`Esa factura es de ${next.customer}, no de este cliente.`);
    else choose(next);
  }

  const items = Object.entries(quantities).filter(([, quantity]) => quantity > 0).map(([variant_id, quantity]) => ({ variant_id, quantity }));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!invoice || items.length === 0) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("request_return", { p_invoice: invoice.invoice_number, p_kind: kind, p_items: items, p_note: note });
    setBusy(false);
    if (error) {
      console.error("No se pudo registrar el cambio.", error);
      setErrorMessage(t(error.message.includes("RETURN_EXPIRED") ? "Ya pasaron los 9 días para pedir cambios de esa factura." : error.message.includes("TOO_MANY") ? "Esa cantidad es mayor que la que queda por devolver en la factura." : "No se pudo guardar. Inténtalo otra vez."));
      return;
    }
    setText("");
    setNote("");
    choose(null);
    onSaved(Number(data));
  }

  return (
    <form className="return-form" onSubmit={(event) => void save(event)}>
      <div className="return-search"><label className="staff-field">{t("Número de factura")}<input required inputMode="numeric" autoComplete="off" placeholder="F-000123" value={text} onChange={(event) => { setText(event.target.value); if (invoice) choose(null); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void find(); } }} /></label><button className="staff-button is-light" type="button" disabled={busy || !text.trim()} onClick={() => void find()}>{t("Buscar")}</button></div>
      {isCustomer && !invoice && !errorMessage && <p><small>{t("Está arriba en tu factura y también en Mis pedidos.")}</small></p>}
      {invoice?.expired && <p className="voucher-alert" role="alert">{isCustomer
        ? t("Los {count} días para cambiar esa factura terminaron el {date}. Ya no se puede cambiar.", { count: returnDays, date: shortDate(invoice.until) })
        : `La factura de ${invoice.customer} venció para cambios el ${shortDate(invoice.until)}. Solo se permiten ${returnDays} días.`}</p>}
      {invoice && !invoice.expired && (
        <>
          {!isCustomer && <p><strong>{invoice.customer}</strong> · {invoice.code}</p>}
          <p>{t("Puedes pedirlo hasta el {date}.", { date: shortDate(invoice.until) })}</p>
          <label className="staff-field">{t("¿Qué necesitas?")}<select value={kind} onChange={(event) => setKind(event.target.value as typeof kind)}>{Object.entries(returnKinds).map(([key, label]) => <option key={key} value={key}>{t(label)}</option>)}</select></label>
          <fieldset><legend>{t("¿Qué vas a enviar y cuántos?")}</legend>
            {invoice.items.map((item) => <label key={item.variant_id}><span>{itemName(item)}<small>{item.available === 0 ? t("Ya se pidió todo") : t("Máximo {count}", { count: item.available })}</small></span><input type="number" inputMode="numeric" min={0} max={item.available} disabled={item.available === 0} value={quantities[item.variant_id] ?? 0} onChange={(event) => setQuantities({ ...quantities, [item.variant_id]: Math.max(0, Math.min(item.available, Math.trunc(Number(event.target.value)) || 0)) })} /></label>)}
          </fieldset>
          <label className="staff-field">{t("Motivo o por qué cosa lo cambia (opcional)")}<input maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="staff-button" type="submit" disabled={busy || items.length === 0}>{t(busy ? "Guardando…" : "Registrar solicitud")}</button>
        </>
      )}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
    </form>
  );
}
