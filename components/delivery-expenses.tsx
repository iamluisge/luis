"use client";

import { useState, type FormEvent } from "react";
import ProofPhoto from "@/components/proof-photo";
import { money, shortDate } from "@/lib/orders";
import { repeatedReceipt, uploadReceipt } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type DeliveryExpense = { id: string; driver: string; category: string; note: string | null; amount: number; photo_path: string; status: "pending" | "approved" | "rejected"; reason: string | null; created_at: string };

const categories = ["Combustible", "Peaje", "Parqueo", "Comida", "Reparaciones", "Otro"];
const states = { pending: { name: "Por revisar", look: "staff-pill" }, approved: { name: "✓ Aprobado", look: "staff-pill is-done" }, rejected: { name: "Rechazado", look: "staff-pill is-out" } };
const missingStep = "Falta un paso: ejecuta en Supabase el archivo 20261228180000_delivery_expenses.sql.";

/** El delivery sube la foto de lo que gastó en la ruta. */
export function NewDeliveryExpense({ onSaved }: { onSaved: (text: string) => void }) {
  const [open, setOpen] = useState(false);
  const [category, setCategory] = useState("Combustible");
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    if (!(Number(amount) > 0)) return setErrorMessage("Escribe cuánto dice el recibo.");
    if (!photo) return setErrorMessage("Falta la foto del recibo.");
    if (category === "Otro" && note.trim().length < 2) return setErrorMessage("Escribe qué compraste.");
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await supabase.rpc("submit_delivery_expense", { p_category: category, p_amount: Number(amount), p_note: note, p_photo: await uploadReceipt(photo, Number(amount)) });
      if (error) throw error;
      setOpen(false);
      setAmount("");
      setNote("");
      setPhoto(null);
      onSaved("Recibo enviado. Cuando administración lo apruebe, se resta de lo que debes entregar.");
    } catch (error) {
      console.error("No se pudo enviar el recibo.", error);
      setErrorMessage(repeatedReceipt(error, "Este recibo") || ((error as { code?: string })?.code === "PGRST202" ? missingStep : "No se pudo enviar el recibo. Revisa tu conexión e inténtalo otra vez."));
    } finally {
      setBusy(false);
    }
  }

  if (!open) return <button className="staff-button" type="button" onClick={() => setOpen(true)}>📷 Subir un recibo</button>;
  return (
    <form className="expense-form" noValidate onSubmit={(event) => void save(event)}>
      <label className="staff-field">¿En qué gastaste?<select value={category} onChange={(event) => setCategory(event.target.value)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
      <label className="staff-field">Total del recibo (RD$)<input type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
      <label className="staff-field">{category === "Otro" ? "¿Qué compraste?" : "Nota (opcional)"}<input maxLength={200} value={note} onChange={(event) => setNote(event.target.value)} /></label>
      <label className="staff-field">Foto del recibo<input type="file" accept="image/*" onChange={(event) => setPhoto(event.target.files?.[0] ?? null)} /></label>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Revisando y enviando…" : "Enviar recibo"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setOpen(false); }}>Cancelar</button></div>
    </form>
  );
}

/** Los recibos, con su estado. Solo el administrador principal los aprueba o rechaza. */
export function DeliveryExpenseList({ expenses, canReview = false, canRemove = false, showDriver = false, onChanged }: { expenses: DeliveryExpense[]; canReview?: boolean; canRemove?: boolean; showDriver?: boolean; onChanged?: (text: string) => void }) {
  const [seen, setSeen] = useState<DeliveryExpense | null>(null);
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function run(name: string, values: Record<string, unknown>, done: string) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc(name, values);
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar el recibo.", error);
      return setErrorMessage(error.message.includes("WRONG_STATUS") ? "Este recibo ya cambió. Cierra y pulsa Actualizar." : error.message.includes("OWNER_REQUIRED") ? "Solo el administrador principal puede revisar los recibos." : "No se pudo guardar. Inténtalo otra vez.");
    }
    setSeen(null);
    onChanged?.(done);
  }
  const review = (approve: boolean) => seen && void run("owner_review_delivery_expense", { p_expense: seen.id, p_approve: approve, p_reason: approve ? null : reason }, approve ? `Recibo de ${money(Number(seen.amount))} aprobado: ya se restó del cuadre.` : `Recibo de ${money(Number(seen.amount))} rechazado: no se resta.`);

  return (
    <>
      <ul className="staff-list">
        {expenses.map((expense) => (
          <li key={expense.id}>
            <span><strong>{expense.category} · {money(Number(expense.amount))}</strong><small>{showDriver && `${expense.driver} · `}{shortDate(expense.created_at)}{expense.note && ` · ${expense.note}`}{expense.reason && ` · Motivo: ${expense.reason}`}</small></span>
            <span className="staff-row-buttons"><span className={states[expense.status].look}>{states[expense.status].name}</span><button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setReason(""); setRejecting(false); setSeen(expense); }}>{canReview && expense.status === "pending" ? "Revisar" : "Ver recibo"}</button></span>
          </li>
        ))}
      </ul>
      {seen && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="receipt-title">
            <h2 id="receipt-title">{seen.category} · {money(Number(seen.amount))}</h2>
            <p>{seen.driver} · {shortDate(seen.created_at)}{seen.note && <><br />{seen.note}</>}</p>
            <ProofPhoto path={seen.photo_path} alt={`Recibo de ${seen.category}`} />
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            {rejecting && <label className="staff-field">¿Por qué lo rechazas? Lo leerá el delivery (opcional)<input autoFocus maxLength={200} value={reason} onChange={(event) => setReason(event.target.value)} /></label>}
            <div className="staff-form-buttons">
              {canReview && !rejecting && seen.status !== "approved" && <button className="staff-button" type="button" disabled={busy} onClick={() => review(true)}>{busy ? "Guardando…" : "Aprobar"}</button>}
              {canReview && !rejecting && seen.status !== "rejected" && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => setRejecting(true)}>Rechazar</button>}
              {rejecting && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => review(false)}>{busy ? "Guardando…" : "Sí, rechazar"}</button>}
              {canRemove && seen.status === "pending" && <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => void run("remove_delivery_expense", { p_expense: seen.id }, "Recibo quitado.")}>Quitar este recibo</button>}
              <button className="staff-button is-light" type="button" disabled={busy} onClick={() => rejecting ? setRejecting(false) : setSeen(null)}>{rejecting ? "Volver" : "Cerrar"}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
