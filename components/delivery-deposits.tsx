"use client";

import { useState, type FormEvent } from "react";
import ProofPhoto from "@/components/proof-photo";
import { money, shortDate } from "@/lib/orders";
import { repeatedReceipt, uploadReceipt } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type DeliveryDeposit = { id: string; driver: string; note: string | null; amount: number; photo_path: string; status: "pending" | "approved" | "rejected"; reason: string | null; reviewed_by: string | null; settled: boolean; created_at: string };

const states = { pending: { name: "Por confirmar", look: "staff-pill" }, approved: { name: "✓ Confirmado", look: "staff-pill is-done" }, rejected: { name: "Rechazado", look: "staff-pill is-out" } };
const missingStep = "Falta un paso: ejecuta en Supabase el archivo 20261228310000_delivery_deposits.sql.";

/** El delivery sube la foto del dinero que depositó en el banco. */
export function NewDeliveryDeposit({ onSaved }: { onSaved: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    if (!(Number(amount) > 0)) return setErrorMessage("Escribe cuánto depositaste.");
    if (!photo) return setErrorMessage("Falta la foto del depósito.");
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await supabase.rpc("submit_delivery_deposit", { p_amount: Number(amount), p_note: note, p_photo: await uploadReceipt(photo, Number(amount)) });
      if (error) throw error;
      setOpen(false);
      setAmount("");
      setNote("");
      setPhoto(null);
      onSaved("Depósito enviado. Cuando administración lo confirme, se resta de lo que debes entregar.");
    } catch (error) {
      console.error("No se pudo enviar el depósito.", error);
      setErrorMessage(repeatedReceipt(error, "Este depósito") || ((error as { code?: string })?.code === "PGRST202" ? missingStep : "No se pudo enviar el depósito. Revisa tu conexión e inténtalo otra vez."));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button className="staff-button" type="button" onClick={() => setOpen(true)}>🏦 Subir un depósito</button>;
  return (
    <form className="expense-form" noValidate onSubmit={(event) => void save(event)}>
      <label className="staff-field">Monto depositado (RD$)<input type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
      <label className="staff-field">Banco o nota (opcional)<input maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <label className="staff-field">Foto del depósito<input type="file" accept="image/*" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} /></label>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Revisando y enviando…" : "Enviar depósito"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setOpen(false); }}>Cancelar</button></div>
    </form>
  );
}

/** Los depósitos, con su estado. Los confirma administración, como los pagos de los clientes. */
export function DeliveryDepositList({ deposits, canReview = false, canRemove = false, showDriver = false, onChanged }: { deposits: DeliveryDeposit[]; canReview?: boolean; canRemove?: boolean; showDriver?: boolean; onChanged?: (text: string) => void }) {
  const [seen, setSeen] = useState<DeliveryDeposit | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const reviewable = canReview && seen !== null && !seen.settled;

  async function run(name: string, values: Record<string, unknown>, done: string) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc(name, values);
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar el depósito.", error);
      return setErrorMessage(error.message.includes("WRONG_STATUS") ? "Este depósito ya cambió. Cierra y recarga la página." : "No se pudo guardar. Inténtalo otra vez.");
    }
    setSeen(null);
    onChanged?.(done);
  }
  const review = (approve: boolean) => seen && void run("admin_review_delivery_deposit", { p_deposit: seen.id, p_approve: approve, p_reason: approve ? null : reason }, approve ? `Depósito de ${money(Number(seen.amount))} confirmado: ya se restó del cuadre.` : `Depósito de ${money(Number(seen.amount))} rechazado: no se resta.`);

  return (
    <>
      <ul className="staff-list">
        {deposits.map((deposit) => (
          <li key={deposit.id}>
            <span className="money-tile">{money(Number(deposit.amount))}</span><span>{showDriver && <strong>{deposit.driver}</strong>}<small>{shortDate(deposit.created_at)}{deposit.note && ` · ${deposit.note}`}{deposit.reviewed_by && ` · Lo revisó ${deposit.reviewed_by}`}{deposit.reason && ` · Motivo: ${deposit.reason}`}</small></span>
            <span className="staff-row-buttons"><span className={states[deposit.status].look}>{states[deposit.status].name}</span><button className={`staff-button${canReview && deposit.status === "pending" ? "" : " is-light"}`} type="button" onClick={() => { setErrorMessage(""); setReason(""); setRejecting(false); setSeen(deposit); }}>{canReview && deposit.status === "pending" ? "Revisar" : "Ver depósito"}</button></span>
          </li>
        ))}
      </ul>
      {seen && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="deposit-title">
            <h2 id="deposit-title">Depósito de {money(Number(seen.amount))}</h2>
            <p>{seen.driver} · {shortDate(seen.created_at)}{seen.note && <><br />{seen.note}</>}</p>
            <ProofPhoto path={seen.photo_path} alt="Foto del depósito" />
            {reviewable && !rejecting && seen.status === "pending" && <p>Antes de confirmar, comprueba que el dinero entró al banco.</p>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            {rejecting && <label className="staff-field">¿Por qué lo rechazas? Lo leerá el delivery (opcional)<input autoFocus maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
            <div className="staff-form-buttons">
              {reviewable && !rejecting && seen.status !== "approved" && <button className="staff-button" type="button" disabled={busy} onClick={() => review(true)}>{busy ? "Guardando…" : "Confirmar"}</button>}
              {reviewable && !rejecting && seen.status !== "rejected" && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => setRejecting(true)}>Rechazar</button>}
              {rejecting && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => review(false)}>{busy ? "Guardando…" : "Sí, rechazar"}</button>}
              {canRemove && seen.status === "pending" && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => void run("remove_delivery_deposit", { p_deposit: seen.id }, "Depósito quitado.")}>Quitar este depósito</button>}
              <button className="staff-button is-light" type="button" disabled={busy} onClick={() => rejecting ? setRejecting(false) : setSeen(null)}>{rejecting ? "Volver" : "Cerrar"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
