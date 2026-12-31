"use client";

import { useState, type FormEvent } from "react";
import { reportBackground } from "@/lib/background-error";
import { invoiceName, money } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Lo que devuelve "revoked_collections": facturas revocadas que el delivery todavía no ha explicado. */
export type Revoked = { order_id: string; number: number; reason: string; cash: number; invoice_number: number; created_at: string };

export async function loadRevoked(driver?: string): Promise<Revoked[]> {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("revoked_collections", { p_driver: driver || null });
  if (error && error.code !== "PGRST202") reportBackground("No se pudieron cargar las facturas revocadas.", error);
  return error ? [] : data as Revoked[];
}

const reasons = ["Se cobró por error", "Era de otro cliente", "No se entregó"];
const errors: Record<string, string> = {
  WRONG_STATUS: "Esa factura ya cambió. Cierra y pulsa Actualizar.",
  HAS_RETURNS: "Esta factura tiene un cambio o devolución. Resuélvelo o cancélalo antes de revocarla.",
};

/** Cualquier administrador saca del cuadre una factura que el delivery cobró por error. */
export default function RevokeCollection({ row, driver, onClose, onDone }: { row: { id: string; number: number; invoice_number: number; customer: string; cash: number; total: number }; driver: string; onClose: () => void; onDone: (notice: string) => void }) {
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (reason.trim().length < 3) return setErrorMessage("Escribe por qué se revoca.");
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_revoke_collection", { p_order: row.id, p_reason: reason });
    setBusy(false);
    if (error) {
      console.error("No se pudo revocar la factura.", error);
      const known = Object.keys(errors).find((name) => error.message.includes(name));
      return setErrorMessage(error.code === "PGRST202" ? "Falta activar esta función en la base de datos." : known ? errors[known] : "No se pudo revocar la factura. Inténtalo otra vez.");
    }
    window.dispatchEvent(new Event("winkel-orders"));
    onDone(`Factura ${invoiceName(row.invoice_number)} revocada: ya no está en el cuadre. Ahora ${driver} debe marcar en Mis entregas qué pasó con el pedido ${row.number}.`);
  }

  return (
    <div className="staff-dialog">
      <form role="dialog" aria-modal="true" aria-labelledby="revoke-title" onSubmit={(event) => void save(event)}>
        <h2 id="revoke-title">¿Revocar la factura {invoiceName(row.invoice_number)}?</h2>
        <p><strong>{row.customer}</strong> · Pedido N.º {row.number} · {money(Number(row.total))}</p>
        <p>Sale del cuadre{Number(row.cash) > 0 && <> y se restan <strong>{money(Number(row.cash))}</strong> en efectivo</>}. El pedido vuelve a la lista de {driver}, que debe marcar si no se entregó, si lo entrega al retorno o si sí lo entregó.</p>
        <fieldset className="cash-question is-reasons"><legend>¿Por qué?</legend>
          {reasons.map((text) => <button key={text} type="button" aria-pressed={reason === text} onClick={() => { setErrorMessage(""); setReason(text); }}>{text}</button>)}
        </fieldset>
        <label className="staff-field">Motivo<input required minLength={3} maxLength={300} placeholder="Elige uno arriba o escríbelo" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Un momento…" : "Sí, revocar factura"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </form>
    </div>
  );
}
