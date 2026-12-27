"use client";

import { useEffect, useState } from "react";
import type { Translate } from "@/lib/i18n";
import { returnDays } from "@/lib/returns";

/** La nota de cambios, al pie de la bolsa. El enlace abre la política completa. */
export default function ReturnPolicy({ onRequest, t }: { /** Lleva a Mi cuenta, donde se piden. */ onRequest: () => void; t: Translate }) {
  const [open, setOpen] = useState(false);
  useEffect(() => {
    if (!open) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [open]);

  return (
    <>
      <p className="return-note">{t("Tienes {count} días para pedir un cambio.", { count: returnDays })} <button type="button" onClick={() => setOpen(true)}>{t("Lee nuestra política de cambios y devoluciones.")}</button></p>
      {open && (
        <div className="staff-dialog">
          <div className="return-policy" role="dialog" aria-modal="true" aria-labelledby="policy-title">
            <h2 id="policy-title">{t("Política de cambios y devoluciones")}</h2>
            <ol>
              <li>{t("Tienes {count} días desde que recibes tu factura para pedir un cambio. Pasada esa fecha, no se puede cambiar.", { count: returnDays })}</li>
              <li>{t("Entra a Mi cuenta, escribe el número de tu factura y elige los artículos que quieres cambiar.")}</li>
              <li>{t("Primero nos envías el artículo: entrégaselo al delivery cuando te lleve tu próximo pedido.")}</li>
              <li>{t("Al llegar a la tienda lo revisamos: debe estar intacto y sin usar.")}</li>
              <li>{t("Si califica, te enviamos el cambio en tu próximo envío. Si no califica, te devolvemos tu artículo.")}</li>
              <li>{t("Si compraste con una vendedora, ella puede pedir el cambio por ti.")}</li>
            </ol>
            <div className="staff-form-buttons">
              <button className="staff-button" type="button" autoFocus onClick={() => setOpen(false)}>{t("Entendido")}</button>
              <button className="staff-button is-light" type="button" onClick={() => { setOpen(false); onRequest(); }}>{t("Pedir un cambio")}</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
