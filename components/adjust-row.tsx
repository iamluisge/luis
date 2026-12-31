"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import ItemPhoto from "@/components/item-photo";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices } from "@/lib/ask-notices";
import { money, orderStatuses, statusColors, type OrderStatus } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type AdjustItem = { id: string; productId: string; name: string; option: string; barcode: string | null; stock: number; photo: string | null };
type Holder = { id: string; number: number; status: OrderStatus; dispatched: boolean; name: string; phone: string; units: number };
type Held = { stock: number; orders: Holder[] };
type Counted = { stock: number; held: number; orders: { number: number; packed: boolean; voided: boolean; refund: number }[] };

const missingStep = "Falta un paso: ejecuta en Supabase el archivo 20261230150000_count_with_carts.sql.";
const problems: Record<string, string> = {
  STOCK_CHANGED: "Se vendió, se apartó o llegó mercancía de este artículo mientras lo ajustabas. Ya ves las cantidades nuevas: revísalas y hazlo otra vez.",
  PRODUCT_NOT_FOUND: "Ese artículo ya no existe.",
  TRANSFER_IN_REVIEW: "Ese pedido tiene una transferencia por revisar. Confírmala o recházala en Pagos antes de quitarle algo.",
};
const unitsText = (units: number) => units === 1 ? "1 unidad" : `${units} unidades`;
const isTakeable = (order: Holder) => order.status !== "payment_review" && order.status !== "payment_rejected";

/** Un artículo del inventario. Al ajustarlo se cuenta todo, también lo apartado: si no alcanza, se decide a qué cliente se le quita. */
export default function AdjustRow({ item, reasons, onClear, onSaved }: { item: AdjustItem; reasons: string[]; onClear: () => void; /** Nulo: hay que leer el inventario otra vez. */ onSaved: (stock: number | null) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [held, setHeld] = useState<Held | null>(null);
  const [counted, setCounted] = useState("");
  /** Cuántas se le quitan a cada pedido. */
  const [taking, setTaking] = useState<Record<string, number>>({});
  const [isLeft, setIsLeft] = useState(false);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const resultRef = useRef<HTMLDivElement>(null);
  useEffect(() => { if (message) resultRef.current?.scrollIntoView({ block: "nearest", behavior: "smooth" }); }, [message]);
  const fullName = [item.name, item.option].filter(Boolean).join(" · ");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_product_holders", { p_product: item.productId, p_variants: [item.id] });
    if (error) {
      reportBackground("No se pudo saber quién tiene este artículo.", error);
      return setMessage({ text: "No se pudo saber qué clientes lo tienen. Ciérralo e inténtalo otra vez.", failed: true });
    }
    // Lo que ya va con el delivery no está en la tienda: no se cuenta.
    const found = data as Held;
    setHeld({ stock: found.stock, orders: found.orders.filter((order) => !order.dispatched) });
  }, [item.id, item.productId]);

  const sum = (orders: Holder[]) => orders.reduce((total, order) => total + order.units, 0);
  const inCarts = held ? sum(held.orders.filter((order) => order.status === "reserved")) : 0;
  const inOrders = held ? sum(held.orders) - inCarts : 0;
  const inHands = inCarts + inOrders;
  const isNumber = /^\d{1,6}$/.test(counted) && Number(counted) <= 100_000;
  const total = Number(counted);
  /** Las que tienen los clientes y no están en la tienda. */
  const missing = held && isNumber ? Math.max(0, inHands - total) : 0;
  const taken = Object.values(taking).reduce((all, units) => all + units, 0);
  const newStock = Math.max(0, total - inHands);

  function reset() {
    setCounted("");
    setTaking({});
    setIsLeft(false);
    setReason("");
    setOther("");
  }

  function toggle() {
    setOpen(!open);
    setMessage(null);
    reset();
    setHeld(null);
    if (!open) void load();
  }

  function take(order: Holder, units: number) {
    setIsLeft(false);
    setMessage(null);
    setTaking((current) => ({ ...current, [order.id]: units }));
  }

  /** Primero a los apartados y, entre ellos, al último que lo apartó. */
  function takeFromLast() {
    let left = missing;
    const next: Record<string, number> = {};
    for (const order of [...held!.orders].filter(isTakeable).sort((first, second) => Number(second.status === "reserved") - Number(first.status === "reserved") || second.number - first.number)) {
      const units = Math.min(left, order.units);
      if (units > 0) next[order.id] = units;
      left -= units;
    }
    setIsLeft(false);
    setMessage(null);
    setTaking(next);
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!held) return;
    if (!isNumber) return setMessage({ text: "Escribe cuántos hay, con un número entero. Si no hay, pon 0.", failed: true });
    if (newStock === held.stock && missing === 0) return setMessage({ text: "Esa es la misma cantidad que ya tiene.", failed: true });
    if (missing > 0 && !isLeft && taken !== missing) return setMessage({ text: `Decide a quién se le ${missing === 1 ? "quita la que falta" : `quitan las ${missing} que faltan`}, o pulsa «No quitarle a nadie».`, failed: true });
    const why = reason === "Otro" ? other.trim() : reason;
    if (why.length < 3) return setMessage({ text: "Elige el motivo del ajuste.", failed: true });
    if (isLeft && held.stock === 0) return setMessage({ text: "Si no le quitas a nadie, no hay nada que cambiar.", failed: true });
    setBusy(true);
    setMessage(null);
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_count_stock", {
      p_variant: item.id, p_was: held.stock, p_held: inHands, p_total: total, p_reason: why,
      p_take: isLeft || missing === 0 ? [] : Object.entries(taking).filter(([, quantity]) => quantity > 0).map(([order, quantity]) => ({ order, quantity })),
    });
    setBusy(false);
    if (error) {
      console.error("No se pudo ajustar el inventario.", error);
      setMessage({ text: error.code === "PGRST202" ? missingStep : error.message === "BELOW_DEPOSIT" ? `El apartado ${error.details} ya abonó más de lo que le quedaría. Devuélvele la diferencia en Pagos y depósitos, o quítaselas a otro cliente.` : problems[error.message] ?? "No se pudo guardar el ajuste. Inténtalo otra vez.", failed: true });
      if (error.message === "STOCK_CHANGED") {
        setTaking({});
        await load();
      }
      if (error.message in problems) await onSaved(null);
      return;
    }
    const done = data as Counted;
    const carts = held.orders.filter((order) => order.status === "reserved" && taking[order.id] > 0);
    setMessage({ failed: false, text: [
      `Quedan ${done.stock} para vender${done.held > 0 ? ` y ${done.held} de clientes` : ""}.`,
      !isLeft && missing > 0 && carts.length > 0 && `Se le quitó a ${carts.map((order) => `${order.name} (${taking[order.id]})`).join(", ")}: lo verá en su carrito y le llegará un WhatsApp.`,
      ...done.orders.map((order) => `Pedido ${order.number}: ${order.voided ? "quedó anulado porque no llevaba nada más; avísale tú." : "le llega su prefactura nueva."}${order.packed ? " Sácalo también de la caja." : ""}${Number(order.refund) > 0 ? ` Había pagado de más: devuélvele ${money(Number(order.refund))} o ponlo como saldo a favor en Pagos y depósitos.` : ""}`),
    ].filter(Boolean).join(" ") });
    setOpen(false);
    reset();
    if (done.orders.length > 0) void askOrderNotices().then(() => window.dispatchEvent(new Event("winkel-orders")));
    await onSaved(done.stock);
  }

  return (
    <li className="adjust-row">
      <div>
        {item.photo && <Image className="adjust-photo" src={item.photo} alt="" width={56} height={56} />}
        <span><ItemPhoto variantId={item.id} name={fullName}>{item.name}</ItemPhoto><small>{[item.option, item.barcode].filter(Boolean).join(" · ")}</small></span>
        <span className={`staff-pill${item.stock === 0 ? " is-out" : ""}`}>{item.stock === 1 ? "1 para vender" : `${item.stock} para vender`}</span>
        <button className="staff-button is-light" type="button" aria-expanded={open} disabled={busy} onClick={toggle}>{open ? "Cerrar" : "Ajustar"}</button>
        <button className="staff-button is-light adjust-clear" type="button" aria-label={`Sacar existencia de ${item.name}`} onClick={onClear}>Sacar existencia</button>
      </div>
      {open && !held && !message && <p>Cargando…</p>}
      {open && held && (
        <form noValidate onSubmit={(event) => void save(event)}>
          <div className="adjust-now">
            <strong>El sistema dice que hay {held.stock + inHands}</strong>
            <ul className="clear-options">
              <li>Para vender: <strong>{held.stock}</strong></li>
              {inCarts > 0 && <li>Apartadas por clientes: <strong>{inCarts}</strong></li>}
              {inOrders > 0 && <li>En pedidos por salir: <strong>{inOrders}</strong></li>}
            </ul>
          </div>
          <label className="staff-field">¿Cuántos hay de verdad en la tienda?<input autoFocus type="number" inputMode="numeric" min={0} step={1} aria-label={`Cantidad real de ${fullName}`} value={counted} onChange={(event) => { setCounted(event.target.value); setTaking({}); setIsLeft(false); setMessage(null); }} /></label>
          {inHands > 0 && <small>Cuéntalos todos, también los que están apartados o empacados.</small>}
          {isNumber && missing === 0 && <p className={newStock < held.stock ? "adjust-less" : "adjust-more"} role="status">Quedan {newStock} para vender{inHands > 0 && ` y ${inHands} de clientes, que no se tocan`}.</p>}
          {missing > 0 && (
            <div className="adjust-missing">
              <p className="voucher-warning" role="alert">{held.orders.length === 1 ? `${held.orders[0].name} tiene ${unitsText(inHands)}` : `${held.orders.length} clientes tienen ${unitsText(inHands)}`} y solo hay {total}: {missing === 1 ? "falta 1" : `faltan ${missing}`}. ¿A quién se {missing === 1 ? "la" : "las"} quitas?</p>
              <ul className="staff-list">
                {held.orders.map((order) => {
                  const units = taking[order.id] ?? 0;
                  return (
                    <li key={order.id}>
                      <span><strong>{order.name}</strong><small>Pedido {order.number} · {order.phone}<br />Tiene {order.units}{units > 0 && ` → le quedan ${order.units - units}`}</small></span>
                      <span className="staff-pill" style={{ background: statusColors[order.status], color: "#fff" }}>{orderStatuses[order.status]}</span>
                      {isTakeable(order)
                        ? <span className="adjust-take"><button type="button" aria-label={`Quitarle una menos a ${order.name}`} disabled={units === 0} onClick={() => take(order, units - 1)}>−</button><strong>Quitar {units}</strong><button type="button" aria-label={`Quitarle una más a ${order.name}`} disabled={units >= order.units || taken >= missing} onClick={() => take(order, units + 1)}>+</button></span>
                        : <small>Resuelve primero su pago en Pagos y depósitos.</small>}
                    </li>
                  );
                })}
              </ul>
              <div className="option-choices">
                {held.orders.some(isTakeable) && <button type="button" aria-pressed={!isLeft && taken === missing} onClick={takeFromLast}>{held.orders.length === 1 ? `Quitarle ${missing}` : "Quitárselas al último que apartó"}</button>}
                <button type="button" aria-pressed={isLeft} onClick={() => { setIsLeft(true); setTaking({}); setMessage(null); }}>No quitarle a nadie</button>
              </div>
              {!isLeft && taken > 0 && taken < missing && <p>{missing - taken === 1 ? "Falta decidir 1." : `Falta decidir ${missing - taken}.`}</p>}
              {isLeft && <p>Los clientes se quedan con lo suyo y no queda ninguna para vender. Tendrás que conseguir {missing === 1 ? "la que falta" : `las ${missing} que faltan`}.</p>}
            </div>
          )}
          <div className="option-choices" role="group" aria-label="Motivo del ajuste">{reasons.map((name) => <button key={name} type="button" aria-pressed={reason === name} onClick={() => { setReason(name); setMessage(null); }}>{name}</button>)}</div>
          {reason === "Otro" && <label className="staff-field">¿Cuál es el motivo?<input maxLength={200} value={other} onChange={(event) => setOther(event.target.value)} /></label>}
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : taken > 0 ? `Guardar y quitar ${taken}` : "Guardar ajuste"}</button>
        </form>
      )}
      {message && <div ref={resultRef} className={`adjust-result${message.failed ? " is-failed" : ""}`} role={message.failed ? "alert" : "status"}><strong>{message.failed ? "No se guardó" : "✓ Guardado"}</strong><span>{message.text}</span></div>}
    </li>
  );
}
