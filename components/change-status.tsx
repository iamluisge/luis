"use client";

import { useState } from "react";
import StatusIcon from "@/components/status-icon";
import { askOrderNotices } from "@/lib/ask-notices";
import { orderErrorText } from "@/lib/order-errors";
import { money, orderStatuses, statusColors, statusGlows, type Order, type OrderStatus } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ServerCart } from "@/lib/use-cart";

const moves = ["reserved", "confirmed", "collecting", "preparing", "packed"] as const;
const explains: Partial<Record<OrderStatus, string>> = {
  reserved: "Vuelve a Apartado para editarlo. Se quita el delivery asignado.",
  confirmed: "Vuelve al principio: se imprime la pre-factura y se prepara otra vez.",
  collecting: "Los artículos se pasan otra vez por el lector.",
  preparing: "Se puede volver a empacar. Las hojas de embalaje anteriores ya no sirven.",
  packed: "Queda listo para entregar.",
  shipped: "Ya se entregó a la agencia de transporte.",
  delivered: "Acepta solo si ya recibiste el dinero.",
  voided: "El cliente no puede recibirlo. Los artículos vuelven a las existencias y no afecta su código.",
  cancelled: "Por irresponsabilidad del cliente. Los artículos vuelven a las existencias y cuenta como falta: al acumular 3 se cancela su código.",
};

/** A qué estados puede pasar. Los apartados solo se confirman o se eliminan, y los de la web no vuelven a Apartado. */
function targets(order: Order): OrderStatus[] {
  if (order.status === "reserved") return ["confirmed", "voided"];
  const agency = order.delivery_method === "agency";
  return [
    ...moves.filter((item) => item !== order.status && !((agency || order.from_web) && item === "reserved")),
    ...(agency && order.status === "packed" ? ["shipped"] as const : []),
    ...((order.status === "packed" && !agency) || order.status === "shipped" ? ["delivered"] as const : []),
    "voided", "cancelled",
  ];
}

function problem(error: { message: string; code?: string }) {
  return error.message.includes("HAS_OPEN_CART") ? "el cliente ya tiene otro pedido en Apartado."
    : error.message.includes("WEB_ORDER") ? "se hizo en la página web y no puede volver a Apartado."
    : error.message.includes("ORDER_PAID") ? "ya está pagado y no puede volver a Apartado."
    : error.message.includes("PAYMENT_PENDING") ? "tiene una transferencia sin revisar."
    : error.message.includes("PRICE_CHANGED") ? "un precio cambió; confírmalo aparte para ver el total."
    : error.message.includes("WRONG_STATUS") ? "ya cambió de estado."
    : error.code === "PGRST202" ? "falta pegar el último archivo en Supabase."
    : orderErrorText(error.message) ?? "no se pudo cambiar. Inténtalo otra vez.";
}

/** Solo el administrador principal: pasa uno o varios pedidos del mismo estado al que quiera. */
export default function ChangeStatus({ orders, onClose, onDone }: { orders: Order[]; onClose: () => void; onDone: (next: OrderStatus, text: string) => void }) {
  const supabase = getSupabaseBrowserClient();
  const [left, setLeft] = useState(orders);
  const [next, setNext] = useState<OrderStatus | null>(null);
  const [packages, setPackages] = useState(String(orders[0].packages ?? 1));
  const [info, setInfo] = useState("");
  const [done, setDone] = useState(0);
  const [busy, setBusy] = useState(false);
  /** Anular, cancelar y eliminar se preguntan otra vez antes de hacerlo. */
  const [sure, setSure] = useState(false);
  const [failures, setFailures] = useState<string[]>([]);
  const status = orders[0].status;
  const several = left.length > 1;
  const choices = left.map(targets).reduce((common, own) => common.filter((item) => own.includes(item)));
  const asksPackages = next === "packed" && status !== "shipped";
  const removes = next === "voided" || next === "cancelled";
  const refund = left.reduce((sum, order) => sum + Number(order.paid) + (order.delivery_method === "agency" && order.confirmed_at ? Number(order.transfer_amount) : 0), 0);
  const nameOf = (item: OrderStatus) => status === "reserved" && item === "voided" ? "Eliminar" : orderStatuses[item];

  async function move(order: Order, to: OrderStatus): Promise<{ message: string; code?: string } | null> {
    const client = supabase!;
    if (order.status === "reserved" && to === "confirmed") {
      // Pone los precios al día: si el total cambió, no se confirma a ciegas.
      const { data, error } = await client.rpc("get_cart", { p_customer: order.customer_id });
      if (error) return error;
      const cart = data as ServerCart | null;
      if (cart?.id !== order.id) return { message: "WRONG_STATUS" };
      if (Number(cart.total) !== Number(order.total)) return { message: "PRICE_CHANGED" };
      return (await client.rpc("confirm_order", { p_order: order.id, p_total: Number(cart.total), p_note: cart.note ?? "", p_checkout: { method: "delivery", payment: "cash" }, p_delivery: cart.delivery ? { ...cart.delivery, permanent: false } : null, p_customer: order.customer_id })).error;
    }
    if (to === "shipped") return (await client.rpc("ship_order", { p_order: order.id, p_info: info })).error;
    if (to === "delivered" || to === "voided" || to === "cancelled") return (await client.rpc("staff_resolve_order", { p_order: order.id, p_status: to })).error;
    return (await client.rpc("owner_set_order_status", { p_order: order.id, p_status: to, p_packages: asksPackages ? Number(packages) : null })).error;
  }

  async function save() {
    if (!supabase || !next) return;
    setSure(false);
    setBusy(true);
    setFailures([]);
    const failed: Order[] = [];
    const texts: string[] = [];
    // Los que no tocan dinero ni existencias van juntos; los demás, uno por uno.
    const together = status !== "reserved" && (moves as readonly OrderStatus[]).includes(next);
    const started = together ? left.map((order) => move(order, next)) : null;
    for (const [index, order] of left.entries()) {
      const error = await (started ? started[index] : move(order, next));
      if (!error) continue;
      console.error("No se pudo cambiar el estado.", error);
      failed.push(order);
      texts.push(`N.º ${order.number}: ${problem(error)}`);
    }
    if (status === "reserved" && next === "confirmed" && failed.length < left.length) void askOrderNotices();
    const changed = done + left.length - failed.length;
    setBusy(false);
    if (failed.length === 0) {
      const result = status === "reserved" && next === "voided" ? changed === 1 ? "se eliminó" : "se eliminaron" : `${changed === 1 ? "pasó" : "pasaron"} a ${orderStatuses[next]}`;
      return onDone(next, `${changed === 1 ? `El pedido ${left[0].number}` : `${changed} pedidos`} ${result}.`);
    }
    setDone(changed);
    setLeft(failed);
    setFailures(texts);
  }

  if (sure && next) {
    const verb = next === "cancelled" ? "cancelar" : status === "reserved" ? "eliminar" : "anular";
    return (
      <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape") setSure(false); }}>
        <div role="alertdialog" aria-modal="true" aria-labelledby="sure-title">
          <h2 id="sure-title">¿Seguro que deseas {verb} {several ? <>estos {left.length} pedidos</> : <>el pedido N.º {left[0].number}</>}?</h2>
          {several && <p>{left.map((order) => `N.º ${order.number}`).join(", ")}</p>}
          <p>{status === "reserved" ? "Los artículos vuelven a las existencias. No se puede deshacer." : explains[next]}</p>
          {refund > 0 && <p className="order-due">Ya hay {money(refund)} pagados: coordina la devolución.</p>}
          <div className="staff-form-buttons">
            <button className="staff-button" type="button" onClick={() => void save()}>Aceptar</button>
            <button className="staff-button is-light" type="button" autoFocus onClick={() => setSure(false)}>Cancelar</button>
          </div>
        </div>
      </div>
    );
  }

  return (
    <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape" && !busy) onClose(); }}>
      <div role="dialog" aria-modal="true" aria-labelledby="status-title">
        <h2 id="status-title">{several ? `Cambiar ${left.length} pedidos` : `Cambiar el pedido N.º ${left[0].number}`}</h2>
        <p>Ahora {several ? "están" : "está"} en <strong style={{ color: statusColors[status] }}>{orderStatuses[status]}</strong>. ¿A cuál {several ? "los" : "lo"} pasas?</p>
        <div className="status-choices">
          {choices.map((item) => (
            <button key={item} type="button" aria-pressed={item === next} disabled={busy} style={{ "--status": statusColors[item], "--glow": statusGlows[item] } as React.CSSProperties} onClick={() => { setNext(item); setFailures([]); }}><StatusIcon status={item} />{nameOf(item)}</button>
          ))}
        </div>
        {next && <p>{status !== "reserved" ? explains[next] : next === "confirmed" ? "Van por delivery y pagan en efectivo al recibir. Cada cliente recibe su pre-factura. Los de agencia o transferencia se confirman aparte." : "Los artículos vuelven a las existencias. No se puede deshacer."}</p>}
        {removes && refund > 0 && <p className="order-due">Ya hay {money(refund)} pagados: coordina la devolución.</p>}
        {asksPackages && <label className="staff-field">{several ? "Paquetes de cada pedido" : "Paquetes"}<input type="number" inputMode="numeric" min={1} max={200} disabled={busy} value={packages} onChange={(event) => setPackages(event.target.value)} /></label>}
        {next === "shipped" && <label className="staff-field">Agencia y número de guía<input maxLength={200} disabled={busy} value={info} onChange={(event) => setInfo(event.target.value)} /></label>}
        {failures.length > 0 && <div className="staff-error" role="alert">{done > 0 && <p>{done === 1 ? "Se cambió 1 pedido." : `Se cambiaron ${done} pedidos.`} Estos no:</p>}{failures.map((text) => <p key={text}>{text}</p>)}</div>}
        <div className="staff-form-buttons">
          <button className="staff-button" type="button" disabled={busy || !next || (asksPackages && !(Number(packages) >= 1 && Number(packages) <= 200))} onClick={() => removes ? setSure(true) : void save()}>{busy ? "Un momento…" : "Aceptar"}</button>
          <button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={onClose}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}
