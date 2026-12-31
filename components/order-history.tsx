"use client";

import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { groupHistory, historyTime, type HistoryEntry, type HistoryGroup } from "@/lib/order-history";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Todo lo que se le hizo a un pedido, quién y a qué hora. Es interno: el cliente no lo ve en su factura. */
export default function OrderHistory({ order, onClose }: { order: { id: string; number: number }; onClose: () => void }) {
  const [groups, setGroups] = useState<HistoryGroup[] | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("order_history", { p_order: order.id }).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        reportBackground("No se pudo cargar el historial del pedido.", error);
        return setErrorMessage(error.code === "PGRST202" ? "Falta activar el historial en la base de datos." : "No se pudo cargar el historial. Inténtalo otra vez.");
      }
      setGroups(groupHistory(data as HistoryEntry[]));
    });
    return () => { active = false; };
  }, [order.id]);

  useEffect(() => {
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", close);
    return () => window.removeEventListener("keydown", close);
  }, [onClose]);

  return (
    <div className="staff-dialog">
      <section className="order-history" role="dialog" aria-modal="true" aria-labelledby="history-title">
        <h2 id="history-title">Historial del pedido N.º {order.number}</h2>
        <p>Solo lo ve el personal.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {!groups && !errorMessage && <p role="status">Cargando…</p>}
        {groups?.length === 0 && <p>Todavía no hay movimientos anotados.</p>}
        {groups && groups.length > 0 && (
          <ol>
            {groups.map((group) => (
              <li key={group.id} className={`is-${group.kind}`}>
                <header><strong>{group.actor}</strong><time dateTime={group.at}>{historyTime(group.at)}</time></header>
                {group.lines.map((line, index) => <span key={index}>{line}</span>)}
              </li>
            ))}
          </ol>
        )}
        <button className="staff-button" type="button" autoFocus onClick={onClose}>Cerrar</button>
      </section>
    </div>
  );
}

/** Imprimir no se detiene por esto: si falla, solo queda sin anotar. */
export async function logPrint(orders: { id: string }[], kind: "slip" | "invoice" | "package") {
  const { error } = await getSupabaseBrowserClient()!.rpc("log_order_print", { p_orders: orders.map(({ id }) => id), p_kind: kind });
  if (error) console.warn("No se pudo anotar la impresión en el historial.", error);
}
