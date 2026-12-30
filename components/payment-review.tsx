"use client";

import { useState, type ReactNode } from "react";
import VoucherCheck from "@/components/voucher-check";
import { money, type OrderPayment, type OrderStatus } from "@/lib/orders";
import { voucherErrorText, type CheckedVoucher } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type ReviewResult = { approved: boolean; reason: string; excess: number };

/** El comprobante de un pago: administración lo confirma o lo rechaza y decide qué hacer con lo que sobre. */
export default function PaymentReview({ order, payment, canReview, details, onClose, onDone }: {
  order: { id: string; number: number; status: OrderStatus; due: number; firstName: string };
  payment: Omit<OrderPayment, "created_at">;
  canReview: boolean;
  details: ReactNode;
  onClose: () => void;
  onDone: (result: ReviewResult) => void;
}) {
  const [checked, setChecked] = useState<CheckedVoucher | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [keep, setKeep] = useState(true);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // El del delivery se cobra al entregar: si transfirió menos, lo que falte lo paga en efectivo.
  const fromDriver = order.status === "packed";
  const expected = Number(payment.amount);
  const due = fromDriver ? order.due : expected;
  const received = Number(typed ?? checked?.amount ?? expected);
  const excess = Math.max(0, Math.round((received - due) * 100) / 100);
  const short = !fromDriver && received < expected;

  async function decide(approved: boolean) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(fromDriver ? "admin_review_transfer" : "admin_review_payment", {
      p_order: order.id, p_approved: approved, p_reason: reason, p_reference: checked?.reference ?? null, p_hash: checked?.hash ?? null,
      ...(approved && { p_received: received, p_keep_excess: keep }),
    });
    setBusy(false);
    if (error) {
      console.error("No se pudo revisar el pago.", error);
      return setErrorMessage(voucherErrorText(error) || (error.message.includes("WRONG_STATUS") ? "Este pago ya se revisó o el pedido cambió. Cierra y recarga la página." : "No se pudo guardar. Inténtalo otra vez."));
    }
    onDone({ approved, reason: reason.trim(), excess: approved && keep ? excess : 0 });
  }

  return (
    <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <div className="payment-dialog" role="dialog" aria-modal="true" aria-labelledby="voucher-title">
        <h2 id="voucher-title">Pago del pedido N.º {order.number}</h2>
        <p>{details}<br />Monto: <strong>{money(expected)}</strong></p>
        <VoucherCheck path={payment.voucher_path} paymentId={payment.id} expected={expected} saved={payment} readOnly={!canReview} onChecked={setChecked} />
        {canReview && !rejecting && (
          <>
            <label className="staff-field">Monto que dice el comprobante (RD$)<input type="number" inputMode="decimal" min={0.01} step="0.01" value={typed ?? String(received)} onChange={(event) => setTyped(event.target.value)} /></label>
            {short && <p className="voucher-alert" role="alert">Faltan {money(expected - received)}. Rechaza el pago y dile al cliente cuánto falta.</p>}
            {excess > 0 && (
              <div className="voucher-warning">
                <strong>Depositó {money(excess)} de más.</strong>
                <label className="staff-check"><input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />Dejar el sobrante como saldo a favor de {order.firstName}. Se aplicará solo en su próximo pedido.</label>
                {!keep && <span>Tendrás que devolverle ese dinero.</span>}
              </div>
            )}
          </>
        )}
        {rejecting && <label className="staff-field">Motivo (lo verá {fromDriver ? "el delivery" : "el cliente"})<input autoFocus maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons">
          {rejecting ? <>
            <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => void decide(false)}>{busy ? "Guardando…" : "Rechazar"}</button>
            <button className="staff-button is-light" type="button" disabled={busy} onClick={() => setRejecting(false)}>Volver</button>
          </> : <>
            {canReview && <button className="staff-button" type="button" disabled={busy || !checked || !(received > 0) || short} onClick={() => void decide(true)}>{busy ? "Guardando…" : "Confirmar pago"}</button>}
            {canReview && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setRejecting(true); }}>Rechazar pago</button>}
            <button className="staff-button is-light" type="button" autoFocus onClick={onClose}>Cerrar</button>
          </>}
        </div>
      </div>
    </div>
  );
}

export const rejectedText = (name: string, number: number, reason: string) =>
  `Hola, ${name}. No pudimos confirmar el pago de tu pedido N.º ${number} en Winkel.${reason ? ` Motivo: ${reason}.` : ""} Entra a tu cuenta en ${window.location.origin} y envía un comprobante nuevo en las próximas 24 horas; después el pedido se anula automáticamente.`;
