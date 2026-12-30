"use client";

import { useEffect } from "react";
import { soundAlarm } from "@/lib/notice-sound";

export type CancelledCode = "cancelled" | "permanent";
/** Lo que cuesta activar un código. Está también en la base de datos: code_deposits. */
export const reactivationDeposit = 390;

/** A quien le va a vender a un cliente con el código cancelado, sea vendedora o administración. El cliente ve cancelled-gate.tsx. */
export default function CodeCancelled({ status, customer, reason, onClose }: { status: CancelledCode; customer: string; reason?: string | null; onClose: () => void }) {
  const permanent = status === "permanent";
  useEffect(() => soundAlarm(), []);
  return (
    <div className="staff-dialog">
      <div className="code-cancelled" role="alertdialog" aria-modal="true" aria-labelledby="code-cancelled-title">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6ZM12 8v5M12 16h.01" /></svg>
        <h2 id="code-cancelled-title">{permanent ? "Código cancelado de forma permanente" : "¡Alerta! Este cliente tiene el código cancelado"}</h2>
        <p><strong>{customer}</strong>{reason && <><br />{reason}</>}</p>
        <p>{permanent
          ? "Este código no puede reactivarse. No es posible crear apartados ni pedidos para este cliente."
          : "No es posible crear apartados ni pedidos para este cliente mientras su código esté cancelado."}</p>
        {!permanent && <p>La única forma de reactivarlo es que deposite RD${reactivationDeposit} y administración confirme el pago. Si te mandó el comprobante, súbelo en Clientes con el botón «Reactivar».</p>}
        <div className="staff-form-buttons"><button className="staff-button is-light" type="button" autoFocus onClick={onClose}>Entendido</button></div>
      </div>
    </div>
  );
}
