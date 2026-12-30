"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import type { StaffDebt } from "@/components/staff-debts";
import { ConfirmStaffWhatsapp } from "@/components/staff-whatsapp";
import type { PayrollEmployee } from "@/lib/attendance";
import { newId } from "@/lib/new-id";
import { money } from "@/lib/orders";
import type { PayDraft } from "@/lib/pay-report";
import { payReceiptBucket } from "@/lib/payments";
import ProofPhoto from "@/components/proof-photo";

type Way = "cash" | "transfer" | "both";
/** "exact": en efectivo, lo que salga la cuenta. "saved": el comprobante que ya estaba guardado. "net": lo que cobra con todo descontado. */
export type PayOrder = { method: Way; cash: number | null; exact: boolean; receipt: File | null; saved: string | null; debt: number; debtId: string; net: number };
const ways: { way: Way; name: string; icon: string }[] = [
  { way: "cash", name: "Efectivo", icon: "M3 6h18v12H3zM12 9.5a2.5 2.5 0 1 0 0 5 2.5 2.5 0 0 0 0-5M6 9v.1M18 15v.1" },
  { way: "transfer", name: "Transferencia", icon: "M3 10 12 4l9 6M5 10v8M10 10v8M14 10v8M19 10v8M3 20h18" },
  { way: "both", name: "Las dos", icon: "M4 8h14l-4-4M20 16H6l4 4" },
];
const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Pagarle a alguien: cuánto se le descuenta de su cuenta pendiente, cómo se le paga y el comprobante. */
export default function PayDialog({ draft, onSave, person, debt, early, reaches, busy, errorMessage, onPay, onClose, onConfirmed }: { /** Se confirmó aquí su WhatsApp. */ onConfirmed: () => Promise<void>; person: PayrollEmployee; debt?: StaffDebt; early: boolean; /** Si tiene WhatsApp confirmado. Sin dato, falta instalar el código en Supabase. */ reaches?: boolean; busy: boolean; errorMessage: string; /** Lo que ya se había guardado sin confirmar. */ draft?: PayDraft | null; /** Lo deja listo, sin pagarle ni enviarle nada. */ onSave: (order: PayOrder) => void; onPay: (order: PayOrder) => void; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [debtId] = useState(newId);
  const [typedDebt, setTypedDebt] = useState(draft?.debt ? String(draft.debt) : "");
  const [method, setMethod] = useState<Way>(draft?.method ?? "cash");
  /** Vacío: lo exacto. */
  const [typedCash, setTypedCash] = useState(draft?.cash != null ? String(draft.cash) : "");
  const [receipt, setReceipt] = useState<{ file: File; url: string } | null>(null);
  useEffect(() => dialog.current?.showModal(), []);
  useEffect(() => () => { if (receipt) URL.revokeObjectURL(receipt.url); }, [receipt]);

  const already = debt?.from_payroll ?? 0;
  const pay = cents((person.pay ?? 0) - already);
  const owed = debt?.balance ?? 0;
  const most = Math.max(0, Math.min(owed, pay));
  const less = cents(Number(typedDebt) || 0);
  const net = cents(pay - less);
  const cash = method === "transfer" ? null : typedCash === "" ? method === "cash" ? Math.max(0, net) : 0 : cents(Number(typedCash) || 0);
  const gap = method === "cash" ? cents(cash! - net) : 0;
  const problem = less > most ? `Lo más que se le puede descontar es ${money(most)}.` : method === "both" && typedCash !== "" && (cash! <= 0 || cash! >= net) ? "En efectivo pon menos que el total: el resto va por transferencia." : "";
  const ready = reaches !== undefined && !problem && !(method === "both" && typedCash === "");

  const saved = method === "cash" ? null : draft?.receipt ?? null;
  const changed = draft && cents(pay - draft.debt) !== draft.net;
  const order: PayOrder = { method, cash, exact: method === "cash" && typedCash === "", receipt: method === "cash" ? null : receipt?.file ?? null, saved, debt: less, debtId, net };

  function submit(event: FormEvent) {
    event.preventDefault();
    if (ready && !busy) onPay(order);
  }

  return (
    <dialog ref={dialog} className="ask-dialog" data-kind="pay" aria-labelledby="pay-title" onCancel={(event) => { event.preventDefault(); if (!busy) onClose(); }}>
      <form className="pay-form" onSubmit={submit}>
        <header>
          <h2 id="pay-title">Pagar a {person.name}</h2>
          <strong className="ask-amount">{money(net)}</strong>
        </header>
        <dl>
          <div><dt>Sueldo de la quincena</dt><dd>{money(person.salary ?? 0)}</dd></div>
          <div><dt>Descuentos</dt><dd>− {money(person.discount ?? 0)}</dd></div>
          {already > 0 && <div><dt>Abono ya descontado</dt><dd>− {money(already)}</dd></div>}
          {less > 0 && <div><dt>Descuento de su cuenta pendiente</dt><dd>− {money(less)}</dd></div>}
        </dl>
        {owed > 0 && (
          <fieldset className="is-debt">
            <legend>Tiene {money(owed)} pendientes</legend>
            <label>¿Cuánto se le descuenta en este pago? (RD$)<input type="number" inputMode="decimal" min={0} step="0.01" placeholder="0.00" value={typedDebt} onChange={(event) => setTypedDebt(event.target.value)} /></label>
            {most > 0 && <div className="pay-chips">
              <button type="button" aria-pressed={less === 0} onClick={() => setTypedDebt("")}>Nada</button>
              <button type="button" aria-pressed={less > 0 && less === cents(most / 2)} onClick={() => setTypedDebt(String(cents(most / 2)))}>La mitad</button>
              <button type="button" aria-pressed={less === most} onClick={() => setTypedDebt(String(most))}>{most === owed ? "Todo" : "Lo más posible"}</button>
            </div>}
            <p><span>Le quedará pendiente</span><b>{money(Math.max(0, cents(owed - less)))}</b></p>
          </fieldset>
        )}
        <fieldset>
          <legend>¿Cómo se le paga?</legend>
          <div className="pay-ways">{ways.map(({ way, name, icon }) => <button key={way} type="button" aria-pressed={method === way} onClick={() => { setMethod(way); setTypedCash(""); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>{name}</button>)}</div>
          {method !== "transfer" && <label>¿Cuánto se le entrega en efectivo? (RD$)<input type="number" inputMode="decimal" min={0} step="0.01" required={method === "both"} placeholder={method === "cash" ? String(Math.max(0, net)) : "0.00"} value={typedCash} onChange={(event) => setTypedCash(event.target.value)} /></label>}
          {method === "both" && ready && <p><span>Por transferencia</span><b>{money(cents(net - cash!))}</b></p>}
          {gap !== 0 && <p><span>{gap > 0 ? "Se le entrega de más" : "Faltará por entregarle"}</span><b>{money(Math.abs(gap))}</b></p>}
          {method !== "cash" && (
            <label className="pay-photo">
              <input type="file" accept="image/*" onChange={(event) => { const file = event.target.files?.[0]; if (file) setReceipt({ file, url: URL.createObjectURL(file) }); }} />
              {/* Foto que todavía está solo en este equipo. */}
              {/* eslint-disable-next-line @next/next/no-img-element */}
              {receipt ? <img src={receipt.url} alt="" /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8h3l2-3h6l2 3h3v11H4zM12 10a3.5 3.5 0 1 0 0 7 3.5 3.5 0 0 0 0-7" /></svg>}
              <span>{receipt || saved ? "Comprobante listo. Toca para cambiarlo" : "Subir la foto del comprobante"}</span>
            </label>
          )}
          {saved && !receipt && <ProofPhoto bucket={payReceiptBucket} path={saved} alt="Comprobante guardado" />}
        </fieldset>
        {changed && <p className="pay-alert">Su cuenta cambió desde que lo guardaste: antes cobraba {money(draft.net)}. Revísalo antes de confirmar.</p>}
        {early && <p className="pay-alert">La quincena todavía no termina: los días que faltan contarán como trabajados.</p>}
        {reaches === undefined ? <p className="pay-alert is-bad" role="alert">Falta un paso: ejecuta en Supabase el código de reportes de pago para poder pagar y enviar el desglose.</p> : reaches ? <p className="pay-alert is-good">✓ WhatsApp confirmado: le llegará el desglose completo de su pago.</p> : (
          <fieldset>
            <legend>Su WhatsApp no está confirmado</legend>
            <span>Confírmalo aquí para que le llegue el desglose, o págale sin enviarlo.</span>
            <ConfirmStaffWhatsapp account={person.id} onDone={onConfirmed} />
          </fieldset>
        )}
        {(problem || errorMessage) && <p className="pay-alert is-bad" role="alert">{problem || errorMessage}</p>}
        <footer className="pay-choices">
          <button type="submit" className="is-main" disabled={busy || !ready}>{busy ? "Guardando…" : reaches ? "Confirmar pago y enviar ahora" : "Confirmar pago"}</button>
          <button type="button" className="is-later" disabled={busy || !ready} onClick={() => onSave(order)}>Guardar y enviar más tarde</button>
          <button type="button" disabled={busy} onClick={onClose}>Cancelar</button>
        </footer>
      </form>
    </dialog>
  );
}
