"use client";

import type { Translate } from "@/lib/i18n";

export type StockAlert = { id: string; variant_id: string; product_id: string; product_name: string; color: string; design: string; size: string; stock: number };

/** Aviso al cliente de que volvió algo que pidió con "Notificarme". */
export default function StockAlerts({ alerts, onSee, onClose, t }: { alerts: StockAlert[]; onSee: (alert: StockAlert) => void; onClose: () => void; t: Translate }) {
  return (
    <div className="staff-dialog store-dialog">
      <div role="alertdialog" aria-modal="true" aria-labelledby="stock-title">
        <h2 id="stock-title">{t("¡Ya está disponible!")}</h2>
        <p>{t("Volvió lo que estabas esperando. Añádelo a tu carrito antes de que se agote.")}</p>
        <ul className="staff-list">
          {alerts.map((alert) => (
            <li key={alert.id}>
              <span><strong>{t(alert.product_name)}</strong><br />{[alert.color, alert.design, alert.size].filter(Boolean).map((text) => t(text)).join(" · ")}</span>
              <button className="staff-button" type="button" onClick={() => onSee(alert)}>{t("Ver producto")}</button>
            </li>
          ))}
        </ul>
        <button className="staff-button is-light" type="button" autoFocus onClick={onClose}>{t("Entendido")}</button>
      </div>
    </div>
  );
}
