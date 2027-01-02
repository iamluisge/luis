"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import Arriving from "@/components/arriving";
import BankAccounts from "@/components/bank-accounts";
import { VoucherField } from "@/components/delivery-fields";
import MyPoints from "@/components/my-points";
import ReturnForm from "@/components/return-form";
import { reportBackground } from "@/lib/background-error";
import { longDay } from "@/lib/calendar";
import type { Translate } from "@/lib/i18n";
import { mineChanged, useMineChanged } from "@/lib/live-store";
import { dueOf, invoiceName, itemName, money, reservedUntil, shortDate, type OrderStatus } from "@/lib/orders";
import UsedPayment from "@/components/used-payment";
import { uploadNewVoucher, usedVoucher } from "@/lib/payments";
import { changeText, mergeChanges, type OrderChange } from "@/lib/receipt";
import { returnDays, returnKinds, type ReturnRequest } from "@/lib/returns";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type MyOrder = {
  id: string;
  number: number;
  status: OrderStatus;
  units: number;
  total: number;
  paid: number;
  credit_applied: number;
  invoice_number: number | null;
  created_at: string;
  delivery_method: "delivery" | "agency";
  transfer_amount: number;
  payment_reason: string | null;
  payment_due_at: string | null;
  shipping_info: string | null;
  public_token: string;
  delivery_date: string | null;
  from_web?: boolean;
};
/** Lo que devuelve "my_order_extras". */
type Extras = { changes: (OrderChange & { order_id: string })[]; returns: ReturnRequest[] };
const returnNames: Record<ReturnRequest["status"], string> = { requested: "El delivery lo recogerá en tu próxima entrega", collected: "El delivery lo lleva a la tienda para revisarlo", received: "Recibido en la tienda", rejected: "No calificó para el cambio. Te devolvemos tu artículo en el próximo envío.", cancelled: "Cancelado" };
function returnText(request: ReturnRequest) {
  if (request.status === "rejected" && request.sent_at) return "No calificó para el cambio. Ya te enviamos tu artículo.";
  if (request.status !== "received" || !request.to_send) return returnNames[request.status];
  return request.sent_at ? "Ya te enviamos tu cambio" : "Cambio aprobado. Te llega en tu próximo envío.";
}
const onTheWay = ["confirmed", "collecting", "preparing", "packed"];

const statusNames: Record<MyOrder["status"], string> = {
  reserved: "Apartado",
  payment_review: "Pago en revisión",
  payment_rejected: "Pago rechazado",
  confirmed: "Confirmado",
  collecting: "En preparación",
  preparing: "En preparación",
  packed: "Empacado",
  shipped: "Enviado por agencia",
  received: "Entregado",
  delivered: "Entregado",
  voided: "Anulado",
  cancelled: "Cancelado",
  expired: "Eliminado",
};
/** Cuántos pedidos salen de entrada; con «Ver más pedidos» salen los demás. */
const firstOrders = 3;
const canResend = (order: MyOrder) => order.status === "payment_rejected" && order.payment_due_at !== null && (Number(order.paid) > Number(order.credit_applied) || new Date(order.payment_due_at) > new Date());

function useMyOrders(visible = true) {
  const [orders, setOrders] = useState<MyOrder[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("my_orders");
    if (error) reportBackground("No se pudieron cargar los pedidos del cliente.", error);
    setFailed(Boolean(error));
    if (!error) setOrders(data as MyOrder[]);
  }, []);
  useEffect(() => {
    if (visible) void load();
  }, [load, visible]);
  useMineChanged(load, visible);
  return { orders, failed, load };
}

const day = 86_400_000;
/** Lo confirmó por error: vuelve a su carrito. Solo mientras la tienda no lo haya empezado. */
function ReopenOrder({ order, onDone, t }: { order: MyOrder; onDone: () => void; t: Translate }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  /** Igual que en "reopen_my_order": le queda el tiempo que tenía, y nunca menos de 24 horas. Con un abono no se elimina. */
  const until = new Date(Math.max(reservedUntil(order.created_at).getTime(), Date.now() + day));
  const days = Math.floor((until.getTime() - Date.now()) / day);
  const expires = Number(order.paid) <= Number(order.credit_applied);

  async function reopen() {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("reopen_my_order", { p_order: order.id });
    setBusy(false);
    if (!error) return onDone();
    console.warn("No se pudo regresar el pedido al carrito.", error);
    setAsking(false);
    setErrorMessage(error.message.includes("HAS_OPEN_CART") ? "Ya tienes otro pedido en tu carrito. Confírmalo o vacíalo primero." : error.message.includes("WRONG_STATUS") ? "La tienda ya empezó a preparar este pedido y no se puede cambiar." : "No se pudo cambiar el pedido. Inténtalo otra vez.");
    window.dispatchEvent(new Event(mineChanged));
  }

  return (
    <div className="order-reopen">
      {errorMessage && <p role="alert">{t(errorMessage)}</p>}
      {asking ? <>
        <p>{t("El pedido regresa a tu carrito y no te lo enviamos hasta que lo confirmes otra vez.")}</p>
        {expires && <p className="is-warning"><strong>⚠️ {days <= 1 ? t("Solo te queda 1 día.") : t("Te quedan {count} días.", { count: days })}</strong> {t("Si lo dejas en el carrito y no lo confirmas antes del {date}, se elimina.", { date: shortDate(until.toISOString()) })}</p>}
        <div><button type="button" disabled={busy} onClick={() => void reopen()}>{t(busy ? "Un momento…" : "Sí, regresarlo al carrito")}</button><button type="button" disabled={busy} onClick={() => setAsking(false)}>{t("No")}</button></div>
      </> : <button type="button" onClick={() => { setErrorMessage(""); setAsking(true); }}>{t("Regresar el pedido al carrito")}</button>}
    </div>
  );
}

function ResendPayment({ order, onSent, t }: { order: MyOrder; onSent: () => void; t: Translate }) {
  const [voucher, setVoucher] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const phone = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!voucher) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await getSupabaseBrowserClient()!.rpc("submit_payment", { p_order: order.id, p_voucher: await uploadNewVoucher(voucher, Number(order.transfer_amount)) });
      if (error) {
        console.error("No se pudo enviar el pago.", error);
        setErrorMessage(error.message.includes("VOUCHER_USED") ? usedVoucher : error.message.includes("PAYMENT_EXPIRED") ? "El plazo de 24 horas venció y el pedido se anuló." : "No se pudo enviar el pago. Inténtalo otra vez.");
        return;
      }
      onSent();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo enviar el pago. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <form className="order-form" onSubmit={send}>
      <p>{t("No pudimos confirmar el pago de tu pedido número {number}.", { number: order.number })} {order.payment_reason && <strong>{t("Motivo:")} {order.payment_reason}</strong>}</p>
      <p>{t("Envía un comprobante nuevo antes del {date}. Después de esa hora, el pedido se anula automáticamente.", { date: shortDate(order.payment_due_at!) })}</p>
      <BankAccounts amount={money(Number(order.transfer_amount))} t={t} />
      <VoucherField onChange={setVoucher} t={t} />
      {errorMessage === usedVoucher ? <UsedPayment order={order.number} t={t} /> : errorMessage && <p className="cart-price-note is-error" role="alert">{t(errorMessage)}</p>}
      <div className="staff-form-buttons">
        <button className="staff-button" type="submit" disabled={busy}>{t(busy ? "Enviando…" : "Enviar pago")}</button>
        {phone && <a className="staff-button is-light" href={`https://wa.me/${phone}`} target="_blank" rel="noreferrer">{t("Contactar a la tienda")}</a>}
      </div>
    </form>
  );
}

/** Aviso al entrar a la web cuando administración rechazó un pago. */
export function RejectedPayment({ hidden, t }: { hidden: boolean; t: Translate }) {
  const { orders, load } = useMyOrders(!hidden);
  const [closed, setClosed] = useState<string[]>([]);
  const [sent, setSent] = useState(false);
  const order = orders?.find((item) => canResend(item) && !closed.includes(item.id));
  if (hidden || (!order && !sent)) return null;
  return (
    <div className="staff-dialog">
      <div className="payment-dialog" role="alertdialog" aria-modal="true" aria-labelledby="payment-title">
        <h2 id="payment-title">{t(sent ? "✓ Pago enviado" : "Tu pago fue rechazado")}</h2>
        {sent || !order ? <p>{t("Tu pago está en revisión. Te avisaremos aquí si hace falta algo más.")}</p> : <ResendPayment key={order.id} order={order} t={t} onSent={() => { setSent(true); void load(); }} />}
        <button className="staff-button is-light" type="button" onClick={() => { if (sent) setSent(false); else if (order) setClosed((ids) => [...ids, order.id]); }}>{t(sent ? "Entendido" : "Ahora no")}</button>
      </div>
    </div>
  );
}

export default function MyOrders({ t }: { t: Translate }) {
  const { orders: placed, failed, load } = useMyOrders();
  // Los apartados que se eliminaron también salen, para que sepa qué pasó con ellos.
  const [removed, setRemoved] = useState<MyOrder[]>([]);
  const loadRemoved = useCallback(() => {
    void getSupabaseBrowserClient()!.rpc("my_removed_orders").then(({ data, error }) => {
      if (!error) setRemoved(data as MyOrder[]);
      // PGRST202: falta instalar 20270101070000_cancelled_order_notice.sql.
      else if (error.code !== "PGRST202") reportBackground("No se pudieron cargar los apartados eliminados.", error);
    });
  }, []);
  useEffect(loadRemoved, [loadRemoved]);
  const orders = placed && [...placed, ...removed].sort((a, b) => b.number - a.number);
  const [extras, setExtras] = useState<Extras | null>(null);
  const [returning, setReturning] = useState(false);
  const [requested, setRequested] = useState<number | null>(null);
  const loadExtras = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("my_order_extras");
    if (error) reportBackground("No se pudieron cargar los cambios del cliente.", error);
    else setExtras(data as Extras | null);
  }, []);
  useEffect(() => { void loadExtras(); }, [loadExtras]);
  const [credit, setCredit] = useState(0);
  const loadCredit = useCallback(() => {
    void getSupabaseBrowserClient()!.rpc("my_credit").then(({ data, error }) => {
      if (error) reportBackground("No se pudo cargar el saldo a favor.", error);
      else setCredit(Number(data));
    });
  }, []);
  useEffect(loadCredit, [loadCredit]);
  useMineChanged(() => { loadRemoved(); loadCredit(); void loadExtras(); });
  const [reopened, setReopened] = useState<number | null>(null);
  const [all, setAll] = useState(false);
  // Lo que está en camino o espera un pago sale siempre, aunque no sea de los últimos.
  const shown = (orders ?? []).filter((order, index) => all || index < firstOrders || onTheWay.includes(order.status) || canResend(order));
  const left = (orders?.length ?? 0) - shown.length;
  const changesOf = (order: MyOrder) => mergeChanges(extras?.changes.filter((change) => change.order_id === order.id) ?? []);
  return (
    <section className="my-orders">
      <MyPoints t={t} />
      <h3>{t("Mis pedidos")}</h3>
      <Arriving t={t} />
      {credit > 0 && <p className="cart-price-note is-active" role="status">{t("Tienes {amount} a tu favor. Se descuentan solos en tu próximo pedido.", { amount: money(credit) })}</p>}
      {failed && <p className="cart-price-note is-error" role="alert">{t("No pudimos cargar tus pedidos. Recarga la página.")}</p>}
      {reopened !== null && <p className="cart-price-note is-active" role="status">✓ {t("El pedido número {number} volvió a tu carrito. Confírmalo cuando estés listo.", { number: reopened })}</p>}
      {orders?.length === 0 && <p>{t("Todavía no has hecho pedidos.")}</p>}
      <ul>
        {shown.map((order) => (
          <li key={order.id} className={`is-${order.status}`}>
            <div><strong>N.º {order.number}</strong><span className={`order-state is-${order.status}`}>{t(statusNames[order.status])}</span></div>
            <small>{shortDate(order.created_at)} · {t("{count} artículos", { count: order.units })} · {money(Number(order.total))}{order.invoice_number && ` · ${t("Factura")} ${invoiceName(order.invoice_number)}`}</small>
            {Number(order.paid) > 0 && !["received", "delivered"].includes(order.status) && <small>{t("Abonaste {paid}. Te falta pagar {due}.", { paid: money(Number(order.paid)), due: money(dueOf(order)) })}</small>}
            {order.delivery_date && onTheWay.includes(order.status) && <small>🚚 {t("Fecha aproximada de entrega:")} <strong>{longDay(order.delivery_date, t("es"))}</strong></small>}
            {changesOf(order).map((change) => <small className="order-due" key={itemName(change)}>{changeText(change)}</small>)}
            {order.units > 0 && <a href={`/prefactura/${order.public_token}`} target="_blank" rel="noreferrer">{t("Ver factura")}</a>}
            {order.status === "confirmed" && order.from_web && order.delivery_method === "delivery" && <ReopenOrder order={order} t={t} onDone={() => { setReopened(order.number); window.dispatchEvent(new Event(mineChanged)); }} />}
            {order.shipping_info && <small>{t("Envío:")} {order.shipping_info}</small>}
            {order.status === "voided" && order.payment_reason && <small>{t(order.payment_reason)}</small>}
            {canResend(order) && <ResendPayment order={order} t={t} onSent={() => void load()} />}
          </li>
        ))}
      </ul>
      {(left > 0 || all) && <div className="my-orders-more"><button className="staff-button is-light" type="button" aria-expanded={all} onClick={() => setAll(!all)}>{all ? t("Ver menos") : t("Ver más pedidos ({count})", { count: left })}</button></div>}
      {extras && (
        <div className="my-returns">
          <h3>{t("Cambios y devoluciones")}</h3>
          {extras.returns.length > 0 && <ul>{extras.returns.map((request) => <li key={request.id}><div><strong>{t(returnKinds[request.kind])} N.º {request.number}</strong></div><small>{request.items.map((item) => `${item.collected ?? item.quantity} × ${itemName(item)}`).join(", ")}</small><small>{t(returnText(request))}{request.reject_reason && ` ${t("Motivo:")} ${request.reject_reason}`}</small></li>)}</ul>}
          {requested !== null && <p className="cart-price-note is-active" role="status">✓ {t("Solicitud número {number} registrada. Entrega los artículos al delivery cuando te lleve tu próximo pedido.", { number: requested })}</p>}
          {(returning
            ? <ReturnForm isCustomer t={t} onSaved={(number) => { setReturning(false); setRequested(number); void loadExtras(); }} />
            : <button className="staff-button is-light" type="button" onClick={() => { setRequested(null); setReturning(true); }}>{t("Pedir un cambio o devolución")}</button>)}
          <small>{t("Tienes {count} días desde que recibes tu factura para pedirlo.", { count: returnDays })}</small>
        </div>
      )}
    </section>
  );
}
