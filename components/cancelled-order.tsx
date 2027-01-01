"use client";

import { useEffect, useState } from "react";
import { reactivationDeposit } from "@/components/code-cancelled";
import DangerSign from "@/components/danger-sign";
import { reportBackground } from "@/lib/background-error";
import type { Translate } from "@/lib/i18n";
import { mineChanged } from "@/lib/live-store";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Cancelled = { numbers: number[]; total: number };

/** La tienda le canceló un pedido: lo ve al entrar a la web, una sola vez. Lo mismo le llega por WhatsApp y por correo. Al tercero sale cancelled-gate.tsx. */
export default function CancelledOrder({ hidden, t }: { hidden: boolean; t: Translate }) {
  const [cancelled, setCancelled] = useState<Cancelled | null>(null);

  useEffect(() => {
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const { data, error } = await getSupabaseBrowserClient()!.rpc("my_cancelled_orders");
      if (!error) setCancelled(data as Cancelled | null);
      // PGRST202: falta instalar 20270101070000_cancelled_order_notice.sql.
      else if (error.code !== "PGRST202") reportBackground("No se pudo saber si le cancelaron un pedido.", error);
    };
    const back = () => void look();
    back();
    const timer = window.setInterval(back, 60_000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener(mineChanged, back);
    return () => { window.clearInterval(timer); window.removeEventListener(mineChanged, back); document.removeEventListener("visibilitychange", back); };
  }, []);

  async function close(numbers: number[]) {
    setCancelled(null);
    const { error } = await getSupabaseBrowserClient()!.rpc("seen_cancelled_orders", { p_numbers: numbers });
    if (error) reportBackground("No se pudo anotar que vio el pedido cancelado.", error);
  }

  if (hidden || !cancelled) return null;
  const { numbers, total } = cancelled;
  return (
    <div className="staff-dialog">
      <div className="order-alert" role="alertdialog" aria-modal="true" aria-labelledby="order-alert-title" aria-describedby="order-alert-text">
        <span className="order-alert-sign"><DangerSign /></span>
        <h2 id="order-alert-title">{t(numbers.length > 1 ? "Pedidos cancelados" : "Pedido cancelado")}</h2>
        <strong>N.º {numbers.join(", ")}</strong>
        <p id="order-alert-text">{t("Lo cancelamos por irresponsabilidad: no se cumplió con lo acordado.")}</p>
        <div className="order-alert-count" role="img" aria-label={t("{total} de 3 pedidos cancelados", { total })}>{[1, 2, 3].map((step) => <i key={step} className={step <= total ? "is-on" : undefined}>{step <= total ? "✕" : step}</i>)}</div>
        <p>{t("Al tercero se cancela tu código. Reactivarlo cuesta RD{amount}.", { amount: `$${reactivationDeposit}` })}</p>
        <button type="button" autoFocus onClick={() => void close(numbers)}>{t("Entendido")}</button>
      </div>
    </div>
  );
}
