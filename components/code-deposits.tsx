"use client";

import { useState, type FormEvent } from "react";
import { reactivationDeposit } from "@/components/code-cancelled";
import VoucherCheck from "@/components/voucher-check";
import { formatPhone } from "@/lib/dominican-republic";
import { money, shortDate } from "@/lib/orders";
import { RepeatedReceipt, uploadNewVoucher, usedVoucher, voucherErrorText, type CheckedVoucher, type VoucherReading } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type CodeDeposit = {
  id: string; status: "submitted" | "approved" | "rejected"; amount: number; credited: number; voucher_path: string; reason: string | null; created_at: string;
  reading: VoucherReading | null; reference: string | null; image_hash: string | null; sent_by: string | null; reviewed_by: string | null; customer: string; code: string; phone: string | null;
};
const states = { submitted: { name: "Por confirmar", look: "staff-pill" }, approved: { name: "✓ Código activado", look: "staff-pill is-done" }, rejected: { name: "Rechazado", look: "staff-pill is-out" } };

/** El cliente mandó su depósito por otro lado: quien lo atiende sube la foto, y administración la confirma en Pagos. */
export function SendCodeDeposit({ customer, onClose, onSent }: { customer: { id: string; name: string }; onClose: () => void; onSent: () => void }) {
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!photo || busy) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await getSupabaseBrowserClient()!.rpc("submit_code_deposit", { p_voucher: await uploadNewVoucher(photo, reactivationDeposit), p_customer: customer.id });
      if (error) throw error;
      onSent();
    } catch (error) {
      console.error("No se pudo enviar el depósito del código.", error);
      const said = (error as { message?: string })?.message ?? "";
      setErrorMessage(error instanceof RepeatedReceipt || said.includes("VOUCHER_USED") ? usedVoucher : said.includes("WRONG_STATUS") ? "Este cliente ya tiene un depósito por confirmar, o su código ya está activo. Recarga la página." : "No se pudo enviar el depósito. Inténtalo otra vez.");
      setBusy(false);
    }
  }
  return (
    <div className="staff-dialog">
      <form role="dialog" aria-modal="true" aria-labelledby="send-code-deposit" onSubmit={(event) => void send(event)}>
        <h2 id="send-code-deposit">Reactivar código</h2>
        <p><strong>{customer.name}</strong></p>
        <p>La única forma de reactivarlo es que el cliente deposite {money(reactivationDeposit)}, que es el precio de activar el código. Sube la foto de su comprobante: el código se activa solo cuando administración confirme el pago en Pagos y depósitos.</p>
        <label className="staff-field">Foto del comprobante<input required type="file" accept="image/*" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} /></label>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons">
          <button className="staff-button" type="submit" disabled={busy || !photo}>{busy ? "Enviando…" : "Enviar para confirmar"}</button>
          <button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button>
        </div>
      </form>
    </div>
  );
}

/** Los depósitos para activar códigos. Al confirmar uno, el código se activa y al cliente se le avisa por WhatsApp. */
export function CodeDepositList({ deposits, onChanged }: { deposits: CodeDeposit[]; onChanged: (text: string) => void }) {
  const [seen, setSeen] = useState<CodeDeposit | null>(null);
  return (
    <>
      <ul className="staff-list">
        {deposits.map((deposit) => (
          <li key={deposit.id}>
            <span><strong>{deposit.customer} · {money(Number(deposit.amount) + Number(deposit.credited))}</strong><small>{deposit.code}{deposit.phone && ` · ${formatPhone(deposit.phone)}`} · {shortDate(deposit.created_at)} · {deposit.sent_by ? `Lo subió ${deposit.sent_by}` : "Lo envió el cliente"}{deposit.reviewed_by && ` · Lo revisó ${deposit.reviewed_by}`}{deposit.reason && ` · Motivo: ${deposit.reason}`}</small></span>
            <span className="staff-row-buttons"><span className={states[deposit.status].look}>{states[deposit.status].name}</span><button className={`staff-button${deposit.status === "submitted" ? "" : " is-light"}`} type="button" onClick={() => setSeen(deposit)}>{deposit.status === "submitted" ? "Revisar" : "Ver comprobante"}</button></span>
          </li>
        ))}
      </ul>
      {seen && <ReviewCodeDeposit key={seen.id} deposit={seen} onClose={() => setSeen(null)} onDone={(text) => { setSeen(null); onChanged(text); }} />}
    </>
  );
}

function ReviewCodeDeposit({ deposit, onClose, onDone }: { deposit: CodeDeposit; onClose: () => void; onDone: (text: string) => void }) {
  const [checked, setChecked] = useState<CheckedVoucher | null>(null);
  const [typed, setTyped] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const canReview = deposit.status === "submitted";
  const price = Number(deposit.amount);
  const received = Number(typed ?? checked?.amount ?? price);
  const extra = Math.max(0, Math.round((received - price) * 100) / 100);
  const short = received < price;

  async function decide(approve: boolean) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_review_code_deposit", { p_deposit: deposit.id, p_approve: approve, p_reason: reason, p_reference: checked?.reference ?? null, p_hash: checked?.hash ?? null, p_received: approve ? received : null });
    setBusy(false);
    if (error) {
      console.error("No se pudo revisar el depósito del código.", error);
      return setErrorMessage(error.message.includes("RECEIVED_LESS") ? `Activar el código cuesta ${money(price)}. Recházalo y dile al cliente cuánto falta.` : voucherErrorText(error) || (error.message.includes("WRONG_STATUS") ? "Este depósito ya se revisó o el código ya cambió. Cierra y recarga la página." : "No se pudo guardar. Inténtalo otra vez."));
    }
    onDone(approve
      ? `Pago confirmado: el código ${deposit.code} de ${deposit.customer} está activo otra vez. Se le avisa por WhatsApp.${extra > 0 ? ` ${money(extra)} quedaron como saldo a su favor.` : ""}`
      : `Depósito de ${deposit.customer} rechazado: su código sigue cancelado y verá el motivo en la página.`);
  }
  return (
    <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <div className="payment-dialog" role="dialog" aria-modal="true" aria-labelledby="code-deposit-title">
        <h2 id="code-deposit-title">Depósito para activar el código {deposit.code}</h2>
        <p>Cliente: <strong>{deposit.customer}</strong><br />{deposit.sent_by ? `Lo subió ${deposit.sent_by}` : "Lo envió el cliente"} · {shortDate(deposit.created_at)}<br />Monto: <strong>{money(price)}</strong></p>
        <VoucherCheck path={deposit.voucher_path} paymentId={deposit.id} expected={price} saved={deposit} readOnly={!canReview} onChecked={setChecked} />
        {canReview && !rejecting && <>
          <label className="staff-field">Monto que dice el comprobante (RD$)<input type="number" inputMode="decimal" min={0.01} step="0.01" value={typed ?? String(received)} onChange={(event) => setTyped(event.target.value)} /></label>
          {short && <p className="voucher-alert" role="alert">Faltan {money(price - received)}. Rechaza el depósito y dile al cliente cuánto falta.</p>}
          {extra > 0 && <p className="voucher-warning">Depositó {money(extra)} de más: quedarán como saldo a su favor.</p>}
          <p>Antes de confirmar, comprueba que el dinero entró al banco. Al confirmar, el código se activa.</p>
        </>}
        {rejecting && <label className="staff-field">Motivo (lo verá el cliente)<input autoFocus maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons">
          {rejecting ? <>
            <button className="staff-button" type="button" disabled={busy} onClick={() => void decide(false)}>{busy ? "Guardando…" : "Rechazar"}</button>
            <button className="staff-button is-light" type="button" disabled={busy} onClick={() => setRejecting(false)}>Volver</button>
          </> : <>
            {canReview && <button className="staff-button" type="button" disabled={busy || !checked || !(received > 0) || short} onClick={() => void decide(true)}>{busy ? "Guardando…" : "Confirmar y activar el código"}</button>}
            {canReview && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setRejecting(true); }}>Rechazar</button>}
            <button className="staff-button is-light" type="button" autoFocus onClick={onClose}>Cerrar</button>
          </>}
        </div>
      </div>
    </div>
  );
}
