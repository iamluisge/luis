"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import RevokeInvoice from "@/components/revoke-invoice";
import OrderHistory, { logPrint } from "@/components/order-history";
import EditOrder from "@/components/edit-order";
import ProofPhoto from "@/components/proof-photo";
import OrderDeposits from "@/components/order-deposits";
import PaymentReview, { rejectedText, type ReviewResult } from "@/components/payment-review";
import ItemPhoto from "@/components/item-photo";
import SendAccount from "@/components/send-account";
import { OrderSlip, PackageSheets, PrintJob } from "@/components/print";
import { askOrderNotices } from "@/lib/ask-notices";
import { longDay } from "@/lib/calendar";
import { attemptText } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { addressOf, chargesText, customerName, daysSince, depositText, dueOf, invoiceName, isTemporary, itemName, money, orderColumns, orderStatuses, paymentText, reminderDays, reservedDays, routeOf, sellerOf, shortDate, type Order, type OrderPayment, type OrderStatus } from "@/lib/orders";
import { noticeText } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const statusList = Object.keys(orderStatuses) as OrderStatus[];
const closed: OrderStatus[] = ["delivered", "voided", "cancelled", "expired"];
// El empacador solo ve lo que le toca preparar.
const packerStatuses: OrderStatus[] = ["confirmed", "collecting", "preparing", "packed"];
const assignable = packerStatuses;
const pageSize = 200;
const emptyFilters = { from: "", to: "", route: "", seller: "", text: "" };
const sorts = {
  route: "Por ruta",
  name: "Cliente, A–Z",
  high: "Total, mayor a menor",
  low: "Total, menor a mayor",
} as const;
type Sort = keyof typeof sorts;
const sortKey = "winkel-orden-pedidos";
// Administración puede cambiar los artículos hasta que sale con el delivery.
const editable: OrderStatus[] = ["confirmed", "collecting", "preparing", "packed"];
type Action = "reopened" | "shipped" | "delivered" | "voided" | "cancelled";
const questions: Record<Action, string> = {
  reopened: "Volverá a Apartado para poder editarlo.",
  shipped: "¿Ya se entregó a la agencia de transporte?",
  delivered: "¿Recibiste el dinero de este pedido?",
  voided: "El cliente avisó que no puede recibirlo. No afecta su código.",
  cancelled: "Por irresponsabilidad del cliente. Cuenta como falta: con 2 seguidos o 3 en total se cancela su código.",
};
/** Lo que cierra el pedido se pregunta en una ventana aparte. */
const removes = (action: Action) => action === "voided" || action === "cancelled";
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const empties: Record<OrderStatus, string> = {
  reserved: "No hay apartados.",
  payment_review: "No hay pagos por revisar.",
  payment_rejected: "No hay pagos rechazados.",
  confirmed: "No hay pedidos confirmados por imprimir.",
  collecting: "No hay pedidos en recolección.",
  preparing: "No hay pedidos preparándose.",
  packed: "No hay pedidos empacados.",
  shipped: "No hay pedidos enviados por agencia.",
  received: "No hay pedidos entregados por facturar.",
  delivered: "Todavía no hay pedidos facturados.",
  voided: "No hay pedidos anulados.",
  cancelled: "No hay pedidos cancelados.",
  expired: "No hay apartados vencidos.",
};

export default function AdminOrders() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [status, setStatus] = useState<OrderStatus | null>(null);
  const [counts, setCounts] = useState<Partial<Record<OrderStatus, number>>>({});
  const [loaded, setLoaded] = useState<{ status: OrderStatus; orders: Order[] } | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [sort, setSort] = useState<Sort>("route");
  const [editing, setEditing] = useState<Order | null>(null);
  const [revoking, setRevoking] = useState<Order | null>(null);
  const [sending, setSending] = useState<Order | null>(null);
  const [view, setView] = useState<"orders" | "items">("orders");
  const [limit, setLimit] = useState(pageSize);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [confirming, setConfirming] = useState<{ id: string; status: Action } | null>(null);
  const [detail, setDetail] = useState("");
  const [voucher, setVoucher] = useState<{ order: Order; payment: OrderPayment } | null>(null);
  const [proof, setProof] = useState<Order | null>(null);
  const [rejected, setRejected] = useState<{ number: number; name: string; phone: string | null; reason: string } | null>(null);
  const [printing, setPrinting] = useState<{ kind: "slip" | "package"; orders: Order[] } | null>(null);
  const [history, setHistory] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [drivers, setDrivers] = useState<{ id: string; full_name: string }[]>([]);
  const router = useRouter();
  const lastRequest = useRef(0);
  const isAdmin = staff.role === "admin";
  const canSell = isAdmin || staff.role === "seller";
  const canPack = isAdmin || staff.role === "packer";
  const canUse = canSell || canPack;
  const tabs = staff.role === "packer" ? packerStatuses : statusList;

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("estado");
    setStatus(tabs.find((item) => item === asked) ?? "confirmed");
    const saved = window.localStorage.getItem(sortKey);
    if (saved && Object.hasOwn(sorts, saved)) setSort(saved as Sort);
  }, [tabs]);

  const load = useCallback(async () => {
    if (!supabase || !status) return;
    const request = ++lastRequest.current;
    let query = supabase.from("customer_orders").select(orderColumns).eq("status", status);
    // Las fechas son días completos de República Dominicana (UTC-4).
    if (filters.from) query = query.gte("created_at", `${filters.from}T00:00:00-04:00`);
    if (filters.to) query = query.lte("created_at", `${filters.to}T23:59:59.999-04:00`);
    // El orden también decide cuáles llegan primero cuando hay más de los que caben.
    if (sort === "high" || sort === "low") query = query.order("total", { ascending: sort === "low" });
    if (sort === "name") query = query.order("customers(first_name)").order("customers(last_name)");
    const [{ data, error }, { data: totals, error: countError }] = await Promise.all([
      query.order("number", { ascending: !closed.includes(status) }).limit(limit).returns<Order[]>(),
      supabase.rpc("order_counts"),
    ]);
    if (request !== lastRequest.current) return;
    if (error || countError) {
      console.error("No se pudieron cargar los pedidos.", error ?? countError);
      setErrorMessage("No se pudieron cargar los pedidos. Recarga la página.");
      return;
    }
    setCounts(totals as Partial<Record<OrderStatus, number>>);
    setLoaded({ status, orders: data });
  }, [filters.from, filters.to, limit, sort, status, supabase]);

  useEffect(() => {
    if (canUse) void load();
  }, [canUse, load]);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name").eq("role", "delivery").order("full_name").then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar los delivery.", error);
      setDrivers(data ?? []);
    });
  }, [isAdmin, supabase]);

  const orders = useMemo(() => loaded?.status === status ? loaded.orders : null, [loaded, status]);
  const visible = useMemo(() => (orders ?? []).filter((order) =>
    (!filters.route || routeOf(order) === filters.route) &&
    (!filters.seller || sellerOf(order) === filters.seller) &&
    plain(`${order.number} ${customerName(order)} ${order.customers.code} ${order.customers.phone ?? ""}`).includes(plain(filters.text.trim()))
  ), [filters.route, filters.seller, filters.text, orders]);

  if (!canUse) return <p>Tu puesto no tiene acceso a los pedidos.</p>;

  const options = (values: string[]) => [...new Set(values)].sort((first, second) => first.localeCompare(second, "es", { numeric: true }));
  const routes = options(visible.map(routeOf));
  const flat = sort === "name" ? [...visible].sort((first, second) => customerName(first).localeCompare(customerName(second), "es")) : visible;
  const chosen = visible.filter((order) => selected.has(order.id));

  function changeStatus(next: OrderStatus) {
    setStatus(next);
    setLimit(pageSize);
    setSelected(new Set());
    setConfirming(null);
    setRejected(null);
    setNotice("");
    setErrorMessage("");
    window.history.replaceState(null, "", `/admin/pedidos?estado=${next}`);
  }

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => on ? next.add(id) : next.delete(id));
      return next;
    });
  }

  function refresh() {
    window.dispatchEvent(new Event("winkel-orders"));
    return load();
  }

  // Imprimir el conduce es lo que pasa el pedido a "Recolectando".
  async function printSlips(list: Order[]) {
    if (!supabase || list.length === 0) return;
    setBusy(true);
    setErrorMessage("");
    if (status === "confirmed") {
      const { error } = await supabase.rpc("collect_orders", { p_orders: list.map((order) => order.id) });
      if (error) {
        console.error("No se pudieron pasar los pedidos a recolectando.", error);
        setErrorMessage("No se pudo imprimir. Inténtalo otra vez.");
        setBusy(false);
        return;
      }
      setNotice(`${list.length === 1 ? `El pedido ${list[0].number} pasó` : `${list.length} pedidos pasaron`} a Recolectando.`);
      setSelected(new Set());
    }
    setBusy(false);
    void logPrint(list, "slip");
    setPrinting({ kind: "slip", orders: list });
  }

  async function assign(list: Order[], driver: string) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("assign_orders", { p_orders: list.map((order) => order.id), p_driver: driver || null });
    setBusy(false);
    if (error) {
      console.error("No se pudo asignar el delivery.", error);
      setErrorMessage("No se pudo asignar el delivery. Inténtalo otra vez.");
      return;
    }
    const name = drivers.find((item) => item.id === driver)?.full_name;
    setNotice(`${list.length === 1 ? `Pedido ${list[0].number}` : `${list.length} pedidos`} ${name ? `para ${name}` : "sin delivery asignado"}.`);
    await refresh();
  }

  async function retry(order: Order) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_retry_delivery", { p_order: order.id });
    setBusy(false);
    setProof(null);
    if (error) {
      console.error("No se pudo volver a enviar el pedido.", error);
      setErrorMessage("No se pudo cambiar el pedido. Recarga la página.");
    } else setNotice(`El pedido ${order.number} sale otra vez${order.assigned_name ? ` con ${order.assigned_name}. Puedes cambiarle el delivery` : ". Dáselo a un delivery en «Asignar pedidos al delivery»"}.`);
    await refresh();
  }

  function seeVoucher(order: Order) {
    const payment = [...order.customer_order_payments].sort((first, second) => second.created_at.localeCompare(first.created_at))[0];
    if (!payment) return;
    setErrorMessage("");
    setVoucher({ order, payment });
  }

  async function resolve(order: Order, next: Action) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setRejected(null);
    setErrorMessage("");
    const { data, error } = await (next === "reopened"
      ? supabase.rpc("reopen_order", { p_order: order.id })
      : next === "shipped"
      ? supabase.rpc("ship_order", { p_order: order.id, p_info: detail })
      : supabase.rpc("staff_resolve_order", { p_order: order.id, p_status: next }));
    setBusy(false);
    setConfirming(null);
    if (error) {
      console.error("No se pudo cambiar el pedido.", error);
      setErrorMessage(error.message.includes("HAS_OPEN_CART") ? "El cliente ya tiene un pedido en apartado. Confírmalo o elimínalo antes: no puede tener dos." : error.message.includes("ORDER_PAID") ? "Este pedido ya está pagado y no se puede editar." : error.message.includes("WRONG_STATUS") ? "Ese pedido ya cambió de estado." : "No se pudo cambiar el pedido. Inténtalo otra vez.");
    } else if (next === "reopened") {
      window.dispatchEvent(new Event("winkel-orders"));
      router.push(`/admin/pedidos/nuevo?cliente=${data}`);
      return;
    } else if (next === "shipped") {
      setNotice(`Pedido ${order.number} en Envío.`);
    } else if (next === "delivered") {
      setNotice(`Pedido ${order.number} facturado.${order.customers.price_type ? "" : ` ${order.customers.first_name} queda como cliente ${order.units - order.gift_units >= 6 ? "mayorista" : "al detalle"}.`}`);
    } else if (order.status === "reserved") {
      setNotice(`Apartado ${order.number} eliminado. Sus unidades volvieron a las existencias.`);
    } else {
      setNotice(`Pedido ${order.number} ${next === "voided" ? "anulado" : "cancelado"}. Sus unidades volvieron a las existencias.`);
    }
    await refresh();
  }

  function reviewed(order: Order, { approved, reason, excess }: ReviewResult) {
    setVoucher(null);
    setRejected(null);
    const extra = excess > 0 ? ` ${money(excess)} quedaron como saldo a favor del cliente.` : "";
    if (order.status === "packed") {
      setNotice(`Transferencia del pedido ${order.number} ${approved ? "confirmada: el delivery ya puede entregarlo" : "rechazada: el delivery lo verá en sus entregas"}.${extra}`);
    } else if (approved) {
      setNotice(`Pago confirmado. El pedido ${order.number} pasó a Confirmado.${extra}`);
      void askOrderNotices().then(load);
    } else {
      setNotice("");
      setRejected({ number: order.number, name: order.customers.first_name, phone: order.customers.phone, reason });
    }
    void refresh();
  }

  function ask(order: Order, next: Action) {
    setDetail("");
    setConfirming({ id: order.id, status: next });
  }

  const rejectedMessage = rejected && rejectedText(rejected.name, rejected.number, rejected.reason);

  // Pagos por agencia, y transferencias que subió el delivery al cobrar.
  const inReview = (order: Order) => order.status === "payment_review" || (order.status === "packed" && order.customer_order_payments.some((payment) => payment.status === "submitted"));

  const failedAttempt = (order: Order) => order.delivery_attempts.find((attempt) => !attempt.reviewed_at);
  const lastNotice = (order: Order) => [...order.order_notices].sort((first, second) => second.created_at.localeCompare(first.created_at))[0];
  const hasProof = (order: Order) => order.delivery_attempts.length > 0 || order.delivery_photo !== null;

  /** Si la prefactura le llegó al cliente y, si no, cómo mandársela a mano. */
  function noticeState(order: Order) {
    const last = lastNotice(order);
    if (!last || !canSell || !editable.includes(order.status)) return null;
    const by = [last.whatsapp_at && "WhatsApp", last.email_at && "correo"].filter(Boolean).join(" y ");
    const text = noticeText(last.kind, order.customers.first_name, order, [], order.public_token);
    return <><br /><strong>Prefactura:</strong> {by ? `enviada por ${by}` : "sin enviar"}{order.customers.phone && <> · <a href={`https://wa.me/1${order.customers.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a></>} · <a href={`/prefactura/${order.public_token}`} target="_blank" rel="noreferrer">Ver</a></>;
  }

  const removing = confirming && removes(confirming.status) ? orders?.find((order) => order.id === confirming.id) : undefined;

  function confirmation(order: Order, next: Action) {
    return (
      <>
        <small>{questions[next]}</small>
        {next === "shipped" && <input autoFocus maxLength={200} placeholder="Agencia y número de guía" aria-label="Agencia y número de guía" value={detail} onChange={(event) => setDetail(event.target.value)} />}
        <button className="staff-button" type="button" disabled={busy} onClick={() => void resolve(order, next)}>Sí</button>
        <button className="staff-button is-light" type="button" onClick={() => setConfirming(null)}>No</button>
      </>
    );
  }

  function orderRow(order: Order) {
    const days = daysSince(order.created_at);
    const isConfirming = confirming?.id === order.id && !removes(confirming.status);
    return (
      <li className="order-row" key={order.id}>
        {canPack && status === "confirmed" && <input type="checkbox" aria-label={`Elegir el pedido ${order.number}`} checked={selected.has(order.id)} onChange={(event) => toggle([order.id], event.target.checked)} />}
        <details>
          <summary>
            <strong>N.º {order.number}{order.invoice_number && <small>{invoiceName(order.invoice_number)}</small>}</strong>
            <span className="order-customer"><strong>{customerName(order)}</strong><small>{order.customers.code} · {order.customers.phone ? formatPhone(order.customers.phone) : "Sin teléfono"}</small></span>
            <span><span>{routeOf(order)}</span><small>{sellerOf(order)}</small>{order.dispatched_at ? <small className="order-paid">✓ Despachado a {order.assigned_name} el {shortDate(order.dispatched_at)}</small> : order.assigned_name && <small>Delivery: {order.assigned_name}</small>}</span>
            <span>
              <span>{shortDate(order.confirmed_at ?? order.created_at)}</span>
              {order.status === "reserved" && order.source === "store" && !order.saved_at && <small className="order-due">En proceso: sin guardar</small>}
              {order.status === "reserved" && <small className={days >= reminderDays && Number(order.paid) === 0 ? "order-due" : undefined}>{Number(order.paid) > 0 ? `Día ${days} · con abono, no vence` : days >= reminderDays ? `Lleva ${days} días: llama al cliente` : `Día ${days} de ${reservedDays}`}</small>}
              {order.status === "payment_rejected" && order.payment_due_at && <small className="order-due">Hasta el {shortDate(order.payment_due_at)}</small>}
              {order.status === "packed" && failedAttempt(order) && <small className="order-due">{failedAttempt(order)!.returned_at ? "Devuelto a la tienda" : "No se entregó"}: {attemptText(failedAttempt(order)!)}</small>}
              {order.delivery_date && editable.includes(order.status) && <small>Entrega aprox.: {longDay(order.delivery_date)}</small>}
              {order.packages && <small>{order.packages} {order.packages === 1 ? "paquete" : "paquetes"}{order.fragile_sheets > 0 && " · Frágil"}</small>}
            </span>
            <span className="order-total"><strong>{money(Number(order.total))}</strong><small>{order.units} art. · {order.wholesale ? "Por mayor" : "Detalle"}</small>{Number(order.paid) > 0 && <small className="order-paid">{depositText(order)}</small>}</span>
          </summary>
          <p>{isTemporary(order) && <><span className="staff-pill">Dirección temporal</span> </>}{addressOf(order)}{order.note && <><br /><strong>Nota:</strong> {order.note}</>}{order.status !== "reserved" && <><br /><strong>Pago:</strong> {paymentText(order)}</>}{chargesText(order) && <><br />{chargesText(order)}</>}{order.payment_reason && <><br /><strong>Motivo:</strong> {order.payment_reason}</>}{order.shipping_info && <><br /><strong>Envío:</strong> {order.shipping_info}</>}{noticeState(order)}</p>
          <ul className="staff-list">
            {order.customer_order_items.map((item) => (
              <li key={item.variant_id}><span><ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto><small>{item.inventory_variants?.barcode}</small></span><span>{item.quantity.toLocaleString("es-DO")} × {money(Number(item.unit_price))}</span></li>
            ))}
          </ul>
        </details>
        <div className="order-actions">
          {isConfirming && !voucher ? (
            confirmation(order, confirming.status)
          ) : (
            <>
              {isAdmin && order.delivery_method === "delivery" && assignable.includes(order.status) && (
                <select className="order-driver" aria-label={`Delivery del pedido ${order.number}`} disabled={busy} value={order.assigned_to ?? ""} onChange={(event) => void assign([order], event.target.value)}>
                  <option value="">Sin delivery</option>
                  {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.full_name}</option>)}
                </select>
              )}
              {isAdmin && (order.status === "reserved" || (order.delivery_method === "delivery" && assignable.includes(order.status))) && <OrderDeposits order={order} canEdit onChanged={() => void refresh()} />}
              {order.customer_order_payments.length > 0 && <button className={`staff-button${inReview(order) ? "" : " is-light"}`} type="button" onClick={() => seeVoucher(order)}>{inReview(order) ? "Revisar comprobante" : "Ver comprobante"}</button>}
              {isAdmin && hasProof(order) && <button className={`staff-button${order.status === "packed" && failedAttempt(order) ? "" : " is-light"}`} type="button" onClick={() => setProof(order)}>{order.status === "packed" && failedAttempt(order) ? failedAttempt(order)!.returned_at ? "Decidir qué hacer" : "Ver por qué no se entregó" : "Ver pruebas"}</button>}
              {order.status === "payment_review" && !isAdmin && <small>Lo revisa administración.</small>}
              {order.status === "confirmed" && canPack && <button className="staff-button" type="button" disabled={busy} onClick={() => void printSlips([order])}>Imprimir conduce</button>}
              {isAdmin && order.invoice_number && <button className="staff-button is-light" type="button" onClick={() => { void logPrint([order], "invoice"); setPrinting({ kind: "slip", orders: [order] }); }}>Imprimir factura</button>}
              {canSell && order.status === "reserved" && <Link className="staff-button" href={`/admin/pedidos/nuevo?cliente=${order.customer_id}`}>Editar o confirmar</Link>}
              {canSell && order.status === "reserved" && order.customers.phone && <button className="staff-button is-light" type="button" onClick={() => setSending(order)}>Enviar cuenta</button>}
              {isAdmin && editable.includes(order.status) && !order.dispatched_at && <button className="staff-button is-light" type="button" onClick={() => { setNotice(""); setEditing(order); }}>Editar pedido</button>}
              {canSell && order.status === "confirmed" && order.delivery_method === "delivery" && <button className="staff-button is-light" type="button" onClick={() => ask(order, "reopened")}>Volver a apartado</button>}
              {canPack && order.status === "collecting" && <><Link className="staff-button" href={`/admin/pedidos/${order.id}`}>Preparar</Link><button className="staff-button is-light" type="button" onClick={() => void printSlips([order])}>Reimprimir</button></>}
              {canPack && order.status === "preparing" && <Link className="staff-button" href={`/admin/pedidos/${order.id}`}>Continuar</Link>}
              {isAdmin && ((order.status === "packed" && order.delivery_method === "delivery") || order.status === "shipped" || order.status === "received") && <button className="staff-button" type="button" onClick={() => ask(order, "delivered")}>Facturar</button>}
              {canPack && order.status === "packed" && <>{isAdmin && order.delivery_method === "agency" && <button className="staff-button" type="button" onClick={() => ask(order, "shipped")}>Envío</button>}<button className="staff-button is-light" type="button" onClick={() => { void logPrint([order], "package"); setPrinting({ kind: "package", orders: [order] }); }}>Hojas</button></>}
              <button className="staff-button is-light" type="button" onClick={() => setHistory(order)}>Historial</button>
              {canSell && order.status === "reserved" && (isAdmin || Number(order.paid) === 0) && <button className="order-cancel" type="button" onClick={() => ask(order, "voided")}>Eliminar</button>}
              {order.status !== "reserved" && (isAdmin ? !closed.includes(order.status) && order.status !== "received" : canSell && order.status === "confirmed" && Number(order.paid) === 0) && <><button className="order-cancel" type="button" onClick={() => ask(order, "voided")}>Anular</button><button className="order-cancel" type="button" onClick={() => ask(order, "cancelled")}>Cancelar</button></>}
              {staff.isOwner && ["received", "delivered"].includes(order.status) && <button className="order-cancel" type="button" onClick={() => { setNotice(""); setRevoking(order); }}>Revocar factura</button>}
            </>
          )}
        </div>
      </li>
    );
  }

  const items = new Map<string, { name: string; barcode: string; quantity: number; orders: number }>();
  visible.forEach((order) => order.customer_order_items.forEach((item) => {
    const line = items.get(item.variant_id) ?? { name: itemName(item), barcode: item.inventory_variants?.barcode ?? "", quantity: 0, orders: 0 };
    items.set(item.variant_id, { ...line, quantity: line.quantity + item.quantity, orders: line.orders + 1 });
  }));

  return (
    <>
      <div className="staff-heading">
        <h1>Pedidos</h1>
        {canSell && <Link className="staff-button" href="/admin/pedidos/nuevo">Nuevo pedido</Link>}
      </div>
      <div className="order-tabs" role="group" aria-label="Estado de los pedidos">
        {tabs.map((item) => (
          <button key={item} type="button" aria-pressed={item === status} onClick={() => changeStatus(item)}>{orderStatuses[item]}{counts[item] ? <b>{counts[item]}</b> : null}</button>
        ))}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {rejected && rejectedMessage && (
        <div className="staff-card order-selection" role="status">
          <span>Pago del pedido {rejected.number} rechazado. El cliente verá el aviso al entrar a la web y tiene 24 horas.</span>
          {rejected.phone && <a className="staff-button" href={`https://wa.me/1${rejected.phone}?text=${encodeURIComponent(rejectedMessage)}`} target="_blank" rel="noreferrer">Avisar por WhatsApp</a>}
        </div>
      )}

      <section className="staff-card">
        <div className="order-filters">
          <label>Buscar<input type="search" placeholder="N.º de pedido, cliente, código o teléfono" value={filters.text} onChange={(event) => setFilters({ ...filters, text: event.target.value })} /></label>
          <label>Ruta<select value={filters.route} onChange={(event) => setFilters({ ...filters, route: event.target.value })}><option value="">Todas</option>{options((orders ?? []).map(routeOf)).map((route) => <option key={route}>{route}</option>)}</select></label>
          <label>Ordenar<select value={sort} onChange={(event) => { const next = event.target.value as Sort; setSort(next); window.localStorage.setItem(sortKey, next); }}>{Object.entries(sorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Vendedora<select value={filters.seller} onChange={(event) => setFilters({ ...filters, seller: event.target.value })}><option value="">Todas</option>{options((orders ?? []).map(sellerOf)).map((seller) => <option key={seller}>{seller}</option>)}</select></label>
          <label>Desde<input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
          <label>Hasta<input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
          <label>Ver<select value={view} onChange={(event) => setView(event.target.value as typeof view)}><option value="orders">Por pedido</option><option value="items">Por artículo</option></select></label>
          <button className="staff-button is-light" type="button" onClick={() => setFilters(emptyFilters)}>Limpiar filtros</button>
        </div>

        {!orders && !errorMessage && <p>Cargando…</p>}
        {orders && visible.length === 0 && status && <p>{orders.length === 0 && !filters.from && !filters.to ? empties[status] : "Ningún pedido coincide con los filtros."}</p>}
        {status === "confirmed" && view === "orders" && chosen.length > 0 && (
          <div className="order-selection">
            <strong>{chosen.length} {chosen.length === 1 ? "elegido" : "elegidos"}</strong>
            <button className="staff-button" type="button" disabled={busy} onClick={() => void printSlips(chosen)}>Imprimir elegidos</button>
          </div>
        )}
        {view === "orders" && sort !== "route" ? visible.length > 0 && <section className="order-route"><header><h2>{sorts[sort]}</h2><span>{flat.length} {flat.length === 1 ? "pedido" : "pedidos"} · {money(flat.reduce((total, order) => total + Number(order.total), 0))}</span></header><ul>{flat.map(orderRow)}</ul></section> : view === "orders" ? routes.map((route) => {
          const group = visible.filter((order) => routeOf(order) === route);
          return (
            <section className="order-route" key={route}>
              <header>
                {canPack && status === "confirmed" && <input type="checkbox" aria-label={`Elegir toda la ruta ${route}`} checked={group.every((order) => selected.has(order.id))} onChange={(event) => toggle(group.map((order) => order.id), event.target.checked)} />}
                <h2>{route}</h2>
                <span>{group.length} {group.length === 1 ? "pedido" : "pedidos"} · {money(group.reduce((total, order) => total + Number(order.total), 0))}</span>
                {isAdmin && status && assignable.includes(status) && drivers.length > 0 && group.every((order) => order.delivery_method === "delivery") && (
                  <select className="order-driver" aria-label={`Asignar la ruta ${route}`} disabled={busy} value="" onChange={(event) => void assign(group, event.target.value)}>
                    <option value="" disabled>Asignar ruta a…</option>
                    {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.full_name}</option>)}
                  </select>
                )}
                {canPack && (status === "confirmed" || status === "collecting") && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void printSlips(group)}>{status === "confirmed" ? "Imprimir ruta" : "Reimprimir ruta"}</button>}
              </header>
              <ul>{group.map(orderRow)}</ul>
            </section>
          );
        }) : visible.length > 0 && (
          <table className="order-items">
            <thead><tr><th>Código</th><th>Artículo</th><th>Pedidos</th><th>Cantidad</th></tr></thead>
            <tbody>{[...items.entries()].sort(([, first], [, second]) => first.name.localeCompare(second.name, "es")).map(([id, item]) => <tr key={id}><td>{item.barcode}</td><td><ItemPhoto variantId={id} name={item.name}>{item.name}</ItemPhoto></td><td>{item.orders}</td><td><strong>{item.quantity.toLocaleString("es-DO")}</strong></td></tr>)}</tbody>
          </table>
        )}
        {orders?.length === limit && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
      </section>

      {voucher && (
        <PaymentReview
          key={voucher.payment.id}
          order={{ id: voucher.order.id, number: voucher.order.number, status: voucher.order.status, due: dueOf(voucher.order), firstName: voucher.order.customers.first_name }}
          payment={voucher.payment}
          canReview={isAdmin && voucher.payment.status === "submitted" && inReview(voucher.order)}
          details={<>Cliente: <strong>{customerName(voucher.order)}</strong> · {voucher.order.customers.code}{voucher.order.status === "packed" && voucher.order.assigned_name && ` · Lo subió ${voucher.order.assigned_name}`}</>}
          onClose={() => setVoucher(null)}
          onDone={(result) => reviewed(voucher.order, result)}
        />
      )}
      {proof && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="proof-title">
            <h2 id="proof-title">Pruebas del pedido N.º {proof.number}</h2>
            <p>{customerName(proof)} · {proof.customers.code}</p>
            {proof.delivery_photo && <><h3>Entregado{proof.collected_at && ` el ${shortDate(proof.collected_at)}`}{proof.assigned_name && ` por ${proof.assigned_name}`}</h3><ProofPhoto path={proof.delivery_photo} alt="Cliente con el pedido" /></>}
            {proof.delivery_signature && <><h3>Firma del cliente</h3><ProofPhoto path={proof.delivery_signature} alt="Firma del cliente" /></>}
            {[...proof.delivery_attempts].sort((first, second) => second.created_at.localeCompare(first.created_at)).map((attempt) => (
              <div key={attempt.id}><h3>No se entregó el {shortDate(attempt.created_at)}</h3><p>{attemptText(attempt)}{attempt.driver_name && <><br />Lo reportó {attempt.driver_name}</>}{attempt.returned_at && <><br />Volvió a la tienda el {shortDate(attempt.returned_at)}{attempt.returned_by_name && `; lo recibió ${attempt.returned_by_name}`}</>}</p>{attempt.photo_path ? <ProofPhoto path={attempt.photo_path} alt="Prueba de que no se entregó" /> : <p>No subió captura.</p>}</div>
            ))}
            <div className="staff-form-buttons">
              {proof.status === "packed" && failedAttempt(proof) && <button className="staff-button" type="button" disabled={busy} onClick={() => void retry(proof)}>Entregar otra vez</button>}
              <button className="staff-button is-light" type="button" autoFocus onClick={() => setProof(null)}>Cerrar</button>
            </div>
            {proof.status === "packed" && failedAttempt(proof) && <p>Si no va a salir otra vez, cierra y usa Anular o Cancelar.</p>}
          </div>
        </div>
      )}
      {removing && confirming && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="remove-title">
            <h2 id="remove-title">¿Seguro que deseas {removing.status === "reserved" ? "eliminar" : confirming.status === "voided" ? "anular" : "cancelar"} el pedido N.º {removing.number}?</h2>
            <p><strong>{customerName(removing)}</strong> · {removing.units} {removing.units === 1 ? "artículo" : "artículos"} · {money(Number(removing.total))}</p>
            <p>{removing.status === "reserved" ? "El apartado se elimina y sus unidades vuelven a las existencias. No se puede deshacer." : questions[confirming.status]}</p>
            {removing.delivery_method === "agency" && removing.confirmed_at && <p className="order-due">Ya pagó {money(Number(removing.transfer_amount))}: coordina la devolución.</p>}
            {Number(removing.paid) > 0 && <p className="order-due">Abonó {money(Number(removing.paid))}: coordina la devolución.</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void resolve(removing, confirming.status)}>{busy ? "Un momento…" : "Aceptar"}</button><button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={() => setConfirming(null)}>Cancelar</button></div>
          </div>
        </div>
      )}
      {history && <OrderHistory order={history} onClose={() => setHistory(null)} />}
      {sending && <SendAccount order={sending} onClose={() => { setSending(null); void refresh(); }} />}
      {revoking && <RevokeInvoice order={revoking} onClose={() => setRevoking(null)} onDone={(text) => { setRevoking(null); setNotice(text); void refresh(); }} />}
      {editing && <EditOrder order={editing} onClose={() => setEditing(null)} onSaved={(text) => { setEditing(null); setNotice(text); void refresh(); }} />}
      {printing && (
        <PrintJob kind={printing.kind} onDone={() => { setPrinting(null); void refresh(); }}>
          {printing.orders.map((order) => printing.kind === "slip" ? <OrderSlip key={order.id} order={order} /> : <PackageSheets key={order.id} order={order} />)}
        </PrintJob>
      )}
    </>
  );
}
