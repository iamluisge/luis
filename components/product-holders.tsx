"use client";

import { orderStatuses, type OrderStatus } from "@/lib/orders";

export type Holder = {
  variant_id: string;
  quantity: number;
  customer_orders: {
    number: number;
    status: OrderStatus;
    source: "web" | "store";
    saved_at: string | null;
    seller_name: string | null;
    customers: { code: string; first_name: string; last_name: string | null };
  };
};
// Mientras no salen del almacén, siguen siendo parte del total.
export const heldStatuses: OrderStatus[] = ["reserved", "payment_review", "payment_rejected", "confirmed", "collecting", "preparing", "packed"];
export const holderColumns = "variant_id, quantity, customer_orders!inner(number, status, source, saved_at, seller_name, customers(code, first_name, last_name))";

const isDraft = ({ customer_orders: order }: Holder) => order.source === "store" && order.status === "reserved" && !order.saved_at;
export const stateOfHolder = (holder: Holder) => isDraft(holder) ? "En proceso" : orderStatuses[holder.customer_orders.status];

const groups = [
  { title: "Pedidos de la tienda", text: "", includes: (holder: Holder) => holder.customer_orders.source === "store" && !isDraft(holder) },
  { title: "En proceso", text: "Alguien lo está anotando ahora y todavía no ha guardado el pedido.", includes: isDraft },
  { title: "Página web", text: "", includes: (holder: Holder) => holder.customer_orders.source === "web" },
];

/** Qué clientes tienen este artículo, en qué estado y cuántas unidades. */
export default function ProductHolders({ name, holders, onClose }: { name: string; holders: Holder[]; onClose: () => void }) {
  return (
    <div className="staff-dialog" onClick={(event) => { if (event.target === event.currentTarget) onClose(); }} onKeyDown={(event) => { if (event.key === "Escape") onClose(); }}>
      <div className="holders" role="dialog" aria-modal="true" aria-labelledby="holders-title">
        <h2 id="holders-title">¿Quién lo tiene?</h2>
        <p>{name}</p>
        {groups.map((group) => {
          const own = holders.filter(group.includes);
          return (
            <section key={group.title}>
              <h3>{group.title} <b>{own.reduce((sum, holder) => sum + holder.quantity, 0)}</b></h3>
              {own.length === 0 ? <small>Ninguna unidad.</small> : (
                <>
                  {group.text && <small>{group.text}</small>}
                  <ul>
                    {own.map((holder) => {
                      const { number, customers, seller_name: seller, source } = holder.customer_orders;
                      return (
                        <li key={number}>
                          <span><strong>{[customers.first_name, customers.last_name].filter(Boolean).join(" ")}</strong><small>{customers.code} · Pedido {number}{source === "store" && ` · ${seller || "Sin vendedora"}`}</small></span>
                          <span className="staff-pill is-route">{stateOfHolder(holder)}</span>
                          <strong>{holder.quantity}</strong>
                        </li>
                      );
                    })}
                  </ul>
                </>
              )}
            </section>
          );
        })}
        <button className="staff-button is-light" type="button" autoFocus onClick={onClose}>Cerrar</button>
      </div>
    </div>
  );
}
