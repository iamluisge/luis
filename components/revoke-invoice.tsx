"use client";

import { useState, type FormEvent } from "react";
import { masterCodeMissing } from "@/lib/master-code";
import { customerName, invoiceName, money, type Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Result = "packed" | "voided" | "cancelled";
const results: Record<Result, { label: string; detail: string }> = {
  packed: { label: "Se cobró por error: volver a Empacado", detail: "Queda como antes de cobrarlo, con el mismo delivery. Al entregarlo saldrá una factura nueva." },
  voided: { label: "Anular el pedido", detail: "La mercancía vuelve a las existencias. No afecta el código del cliente." },
  cancelled: { label: "El cliente no lo quiso: cancelar", detail: "La mercancía vuelve a las existencias y cuenta como falta: con 2 seguidos o 3 en total se cancela su código." },
};
const errors: Record<string, string> = {
  WRONG_STATUS: "Esa factura ya cambió. Recarga la página.",
  HAS_RETURNS: "Esta factura tiene un cambio o devolución. Resuélvelo o cancélalo antes de revocarla.",
  OWNER_REQUIRED: "Solo el administrador principal puede revocar facturas.",
};

/** Solo para el administrador principal. */
export default function RevokeInvoice({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (notice: string) => void }) {
  const [result, setResult] = useState<Result | "">("");
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!result) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("owner_revoke_invoice", { p_order: order.id, p_result: result, p_reason: reason });
    setBusy(false);
    if (error) {
      console.error("No se pudo revocar la factura.", error);
      const known = Object.keys(errors).find((name) => error.message.includes(name));
      return setErrorMessage(error.code === "PGRST202" ? masterCodeMissing : known ? errors[known] : "No se pudo revocar la factura. Inténtalo otra vez.");
    }
    const { cash, other, settlement } = data as { cash: number; other: number; settlement: number | null };
    const back = [
      Number(cash) > 0 && `Si ya se recibieron los ${money(Number(cash))} en efectivo, hay que devolverlos${settlement ? `: estaban en el cuadre N.º ${settlement}` : ""}.`,
      result !== "packed" && Number(other) > 0 && `El cliente también había pagado ${money(Number(other))} por adelantado o transferencia: coordina la devolución.`,
    ].filter(Boolean).join(" ");
    window.dispatchEvent(new Event("winkel-orders"));
    onDone(`Factura ${invoiceName(order.invoice_number!)} revocada. ${result === "packed" ? `El pedido ${order.number} volvió a estar como antes de cobrarlo.` : `El pedido ${order.number} quedó ${result === "voided" ? "anulado" : "cancelado"} y su mercancía volvió a las existencias.`} ${back}`.trim());
  }

  return (
    <div className="staff-dialog">
      <form role="dialog" aria-modal="true" aria-labelledby="revoke-title" onSubmit={(event) => void save(event)}>
        <h2 id="revoke-title">Revocar la factura {invoiceName(order.invoice_number!)}</h2>
        <p><strong>{customerName(order)}</strong> · Pedido N.º {order.number} · {money(Number(order.total))}</p>
        <fieldset className="revoke-options"><legend>¿Qué hacemos con el pedido?</legend>
          {(Object.keys(results) as Result[]).map((key) => <label key={key}><input required type="radio" name="revoke" checked={result === key} onChange={() => setResult(key)} /><span><strong>{results[key].label}</strong><small>{results[key].detail}</small></span></label>)}
        </fieldset>
        {result !== "" && result !== "packed" && <p className="voucher-warning">Asegúrate de recoger la mercancía: el sistema la pondrá disponible para vender enseguida.</p>}
        <label className="staff-field">¿Por qué?<input required minLength={3} maxLength={300} placeholder="Se cobró por error" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || !result}>{busy ? "Un momento…" : "Revocar factura"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </form>
    </div>
  );
}
