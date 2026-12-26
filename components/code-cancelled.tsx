"use client";

import type { Translate } from "@/lib/i18n";

export type CancelledCode = "cancelled" | "permanent";
export const reactivationDeposit = 390;

// El mismo aviso para el cliente en la web y para quien le va a vender.
export default function CodeCancelled({ status, customer, onClose, t }: { status: CancelledCode; customer?: string; onClose: () => void; t: Translate }) {
  const phone = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");
  const permanent = status === "permanent";
  return (
    <div className="staff-dialog">
      <div className="code-cancelled" role="alertdialog" aria-modal="true" aria-labelledby="code-cancelled-title">
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3l8 3v6c0 5-3.500 8-8 9-4.500-1-8-4-8-9V6ZM12 8v5M12 16h.01" /></svg>
        <h2 id="code-cancelled-title">{t(permanent ? "Código cancelado de forma permanente" : "Código de cliente cancelado")}</h2>
        {customer && <p><strong>{customer}</strong></p>}
        {customer ? (
          <p>{t(permanent
            ? "Este código no puede reactivarse. No es posible crear apartados ni pedidos para este cliente."
            : "No es posible crear apartados ni pedidos para este cliente mientras su código esté cancelado.")}</p>
        ) : (
          <p>{t(permanent
            ? "Conforme a nuestras políticas de compra, tu código fue cancelado de forma definitiva y no puede reactivarse. El depósito de reactivación no es reembolsable."
            : "Conforme a nuestras políticas de compra, tu código de cliente ha sido cancelado y tu cuenta no puede iniciar sesión por el momento.")}</p>
        )}
        {!permanent && (
          <p>{t("La reactivación requiere un depósito de RD{amount}. Si después de reactivarlo un nuevo pedido no es recibido, el código se cancelará de forma permanente y el depósito no será reembolsable.", { amount: `$${reactivationDeposit}` })}</p>
        )}
        <p>{t(customer ? "Solo la administración puede reactivar un código." : "Para más información, comunícate con la administración de Winkel.")}</p>
        <div className="staff-form-buttons">
          {!customer && phone && <a className="staff-button" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">{t("Contactar a la administración")}</a>}
          <button className={`staff-button${customer ? "" : " is-light"}`} type="button" autoFocus onClick={onClose}>{t("Entendido")}</button>
        </div>
      </div>
    </div>
  );
}
