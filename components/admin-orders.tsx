"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import AdminPrepare from "@/components/admin-prepare";
import ChangeStatus from "@/components/change-status";
import ConfirmOrder from "@/components/confirm-order";
import ReprintCode from "@/components/reprint-code";
import RevokeInvoice from "@/components/revoke-invoice";
import OrderHistory, { logPrint } from "@/components/order-history";
import EditOrder from "@/components/edit-order";
import UndoRemoval from "@/components/undo-removal";
import ProofPhoto from "@/components/proof-photo";
import OrderDeposits from "@/components/order-deposits";
import PaymentReview, { rejectedText, type ReviewResult } from "@/components/payment-review";
import ItemPhoto from "@/components/item-photo";
import SendAccount from "@/components/send-account";
import StatusIcon from "@/components/status-icon";
import { OrderSlip, PackageJob, PrintJob, warmPrinter } from "@/components/print";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices } from "@/lib/ask-notices";
import { longDay } from "@/lib/calendar";
import { attemptText } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { addressOf, chargesText, customerName, daysSince, depositText, dueOf, invoiceName, isTemporary, itemName, money, orderColumns, orderStatuses, paymentText, reminderDays, reservedDays, routeOf, sellerOf, shortDate, statusColors, statusGlows, type Order, type OrderPayment, type OrderStatus } from "@/lib/orders";
import { invoiceText, noticeText } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const statusList = Object.keys(orderStatuses) as OrderStatus[];
/** Los que ya terminaron van aparte, en «Cerrados». */
const closed: OrderStatus[] = ["delivered", "voided", "cancelled", "expired"];
// El empacador solo ve lo que le toca preparar.
const packerStatuses: OrderStatus[] = ["confirmed", "collecting", "preparing", "packed"];
const assignable = packerStatuses;
const pageSize = 200;
const emptyFilters = { from: "", to: "", route: "", seller: "", text: "" };
/** Dónde se hizo el pedido. */
const origins = [
  { key: "", label: "Todos", includes: () => true },
  { key: "web", label: "Página web", includes: (order: Order) => order.from_web },
  { key: "store", label: "Sistema interno", includes: (order: Order) => !order.from_web },
] as const;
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
/** El administrador principal los puede pasar a cualquier estado. */
const movable: OrderStatus[] = [...editable, "shipped"];
const colorOf = (status: OrderStatus) => ({ "--status": statusColors[status], "--glow": statusGlows[status] }) as React.CSSProperties;
type Action = "reopened" | "shipped" | "delivered" | "voided" | "cancelled";
const questions: Record<Action, string> = {
  reopened: "Volverá a Apartado para poder editarlo.",
  shipped: "¿Ya se entregó a la agencia de transporte?",
  delivered: "¿Recibiste el dinero de este pedido?",
  voided: "El cliente avisó que no puede recibirlo. No afecta su código.",
  cancelled: "Por irresponsabilidad del cliente. Cuenta como falta: al acumular 3 se cancela su código.",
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

/** Lo último visto de cada estado, y de quién: al volver a una pestaña o a esta pantalla sale al instante mientras se pone al día. */
let remembered: { staffId: string; loaded: Partial<Record<OrderStatus, Order[]>>; counts: Partial<Record<OrderStatus, number>> } | null = null;

export default function AdminOrders() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [status, setStatus] = useState<OrderStatus | null>(null);
  const [counts, setCounts] = useState<Partial<Record<OrderStatus, number>>>(() => remembered?.staffId === staff.id ? remembered.counts : {});
  const [loaded, setLoaded] = useState<Partial<Record<OrderStatus, Order[]>>>(() => remembered?.staffId === staff.id ? remembered.loaded : {});
  useEffect(() => { remembered = { staffId: staff.id, loaded, counts }; }, [counts, loaded, staff.id]);
  const [preparing, setPreparing] = useState<Order | null>(null);
  const [filters, setFilters] = useState(emptyFilters);
  const [origin, setOrigin] = useState<(typeof origins)[number]["key"]>("");
  const [sort, setSort] = useState<Sort>("route");
  const [editing, setEditing] = useState<Order | null>(null);
  const [revoking, setRevoking] = useState<Order | null>(null);
  const [accepting, setAccepting] = useState<Order | null>(null);
  const [moving, setMoving] = useState<Order[] | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  const [showClosed, setShowClosed] = useState(false);
  const [showFilters, setShowFilters] = useState(false);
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
  const [reprinting, setReprinting] = useState<Order[] | null>(null);
  const [history, setHistory] = useState<Order | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  /** El pedido al que se le acaba de quitar algo, y cuándo. */
  const [removed, setRemoved] = useState<{ id: string; at: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const [drivers, setDrivers] = useState<{ id: string; full_name: string }[]>([]);
  const router = useRouter();
  const pathname = usePathname();
  // "Preparar" se abre aquí mismo, con el pedido que ya está cargado. Volver atrás en el navegador lo cierra.
  const opened = preparing && pathname === `/admin/pedidos/${preparing.id}` ? preparing : null;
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
      reportBackground("No se pudieron cargar los pedidos.", error ?? countError);
      setErrorMessage("No se pudieron cargar los pedidos. Recarga la página.");
      return;
    }
    setCounts(totals as Partial<Record<OrderStatus, number>>);
    // Un pedido está en un solo estado: si cambió, sale de donde se vio antes.
    const ids = new Set(data.map((order) => order.id));
    setLoaded((current) => ({ ...Object.fromEntries(Object.entries(current).map(([key, list]) => [key, list.filter((order) => !ids.has(order.id))])), [status]: data }));
  }, [filters.from, filters.to, limit, sort, status, supabase]);

  useEffect(warmPrinter, []);
  useEffect(() => {
    if (canUse && !opened) void load();
  }, [canUse, load, opened]);
  useLive(["orders", "deliveries", "customers"], load, { on: canUse && !opened });

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name").eq("role", "delivery").order("full_name").then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar los delivery.", error);
      setDrivers(data ?? []);
    });
  }, [isAdmin, supabase]);

  const orders = useMemo(() => (status && loaded[status]) ?? null, [loaded, status]);
  const matching = useMemo(() => (orders ?? []).filter((order) =>
    (!filters.route || routeOf(order) === filters.route) &&
    (!filters.seller || sellerOf(order) === filters.seller) &&
    plain(`${order.number} ${customerName(order)} ${order.customers.code} ${order.customers.phone ?? ""}`).includes(plain(filters.text.trim()))
  ), [filters.route, filters.seller, filters.text, orders]);
  const visible = useMemo(() => matching.filter(origins.find((item) => item.key === origin)!.includes), [matching, origin]);

  if (!canUse) return <p>Tu puesto no tiene acceso a los pedidos.</p>;

  const options = (values: string[]) => [...new Set(values)].sort((first, second) => first.localeCompare(second, "es", { numeric: true }));
  const routes = options(visible.map(routeOf));
  const flat = sort === "name" ? [...visible].sort((first, second) => customerName(first).localeCompare(customerName(second), "es")) : visible;
  const chosen = visible.filter((order) => selected.has(order.id));
  // Lo que se puede hacer con varios a la vez, según el estado y el puesto.
  const bulk = {
    slip: canPack && status !== null && status !== "packed" && packerStatuses.includes(status),
    invoice: isAdmin && (status === "received" || status === "delivered"),
    sheets: canPack && status === "packed",
    driver: isAdmin && status !== null && assignable.includes(status) && drivers.length > 0,
    status: staff.isOwner && status !== null && (status === "reserved" || movable.includes(status)),
  };
  const canSelect = view === "orders" && Object.values(bulk).some(Boolean);

  function changeStatus(next: OrderStatus) {
    setStatus(next);
    setLimit(pageSize);
    setSelected(new Set());
    setConfirming(null);
    setMenu(null);
    setRejected(null);
    setNotice("");
    setErrorMessage("");
    window.history.replaceState(null, "", `/admin/pedidos?estado=${next}`);
  }

  function prepare(order: Order) {
    setNotice("");
    setPreparing(order);
    window.history.pushState(null, "", `/admin/pedidos/${order.id}`);
    window.scrollTo(0, 0);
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

  /** A la administración no se le pide el código máster; a la empacadora, cada vez. */
  function reprint(list: Order[], allowed = isAdmin) {
    if (!allowed) return setReprinting(list);
    setReprinting(null);
    void logPrint(list, "package");
    setPrinting({ kind: "package", orders: list });
  }

  // Imprimir la pre-factura es lo que pasa el pedido a "Recolectando"; se sigue en esa pestaña, donde está "Preparar".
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
      changeStatus("collecting");
      setNotice(`${list.length === 1 ? `El pedido ${list[0].number} pasó` : `${list.length} pedidos pasaron`} a Recolectando. Cuando tengas los artículos, pulsa Preparar.`);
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
      setErrorMessage(error.message.includes("WEB_ORDER") ? "Este pedido se hizo en la página web y no puede volver a Apartado." : error.message.includes("HAS_OPEN_CART") ? "El cliente ya tiene un pedido en apartado. Confírmalo o elimínalo antes: no puede tener dos." : error.message.includes("ORDER_PAID") ? "Este pedido ya está pagado y no se puede editar." : error.message.includes("WRONG_STATUS") ? "Ese pedido ya cambió de estado." : "No se pudo cambiar el pedido. Inténtalo otra vez.");
    } else if (next === "reopened") {
      window.dispatchEvent(new Event("winkel-orders"));
      router.push(`/admin/pedidos/nuevo?cliente=${data}`);
      return;
    } else if (next === "shipped") {
      setNotice(`Pedido ${order.number} en Envío.`);
    } else if (next === "delivered") {
      setNotice(`Pedido ${order.number} facturado.${order.customers.price_type ? "" : ` ${order.customers.first_name} queda como cliente ${order.units - order.gift_units >= 6 ? "mayorista" : "al detalle"}.`} Se le envía su factura.`);
      void askOrderNotices().then(load);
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
  const lastNotice = (order: Order, invoiced: boolean) => order.order_notices.filter(({ kind }) => (kind === "invoiced") === invoiced).sort((first, second) => second.created_at.localeCompare(first.created_at))[0];
  const hasProof = (order: Order) => order.delivery_attempts.length > 0 || order.delivery_photo !== null;

  /** Si la pre-factura le llegó al cliente y, si no, cómo mandársela a mano. */
  function noticeState(order: Order) {
    const isInvoiced = order.invoice_number !== null && ["received", "delivered"].includes(order.status);
    const last = lastNotice(order, isInvoiced);
    if (!canSell || (isInvoiced ? false : !last || !editable.includes(order.status))) return null;
    const by = [last?.whatsapp_at && "WhatsApp", last?.email_at && "correo"].filter(Boolean).join(" y ");
    const text = isInvoiced ? invoiceText(order.customers.first_name, order, order.public_token) : noticeText(last!.kind === "changed" ? "changed" : "confirmed", order.customers.first_name, order, [], order.public_token);
    return <><br /><strong>{isInvoiced ? "Factura:" : "Pre-factura:"}</strong> {by ? `enviada por ${by}` : "sin enviar"}{order.customers.phone && <> · <a href={`https://wa.me/1${order.customers.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">Enviar por WhatsApp</a></>} · <a href={`/prefactura/${order.public_token}`} target="_blank" rel="noreferrer">Ver</a></>;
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
    const undelivered = order.status === "packed" ? failedAttempt(order) : undefined;
    const printInvoice = <button className="staff-button is-light" type="button" onClick={() => { void logPrint([order], "invoice"); setPrinting({ kind: "slip", orders: [order] }); }}>Imprimir factura</button>;
    const isConfirming = confirming?.id === order.id && !removes(confirming.status);
    return (
      <li className="order-row" key={order.id} style={colorOf(order.status)}>
        {canSelect && <input type="checkbox" aria-label={`Elegir el pedido ${order.number}`} checked={selected.has(order.id)} onChange={(event) => toggle([order.id], event.target.checked)} />}
        <details>
          <summary>
            <strong>N.º {order.number}{order.invoice_number && <small>{invoiceName(order.invoice_number)}</small>}</strong>
            <span className="order-customer">{order.from_web && <span className="order-web"><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c5 5.5 5 12.5 0 18M12 3c-5 5.5-5 12.5 0 18" /></svg>Página web</span>}<strong>{customerName(order)}</strong><small>{order.customers.phone ? formatPhone(order.customers.phone) : "Sin teléfono"}</small></span>
            <span><span>{routeOf(order)}</span>{order.dispatched_at ? <small className="order-paid">✓ Despachado a {order.assigned_name} el {shortDate(order.dispatched_at)}</small> : order.assigned_name && <small>Delivery: {order.assigned_name}</small>}</span>
            <span>
              <span>{shortDate(order.confirmed_at ?? order.created_at)}</span>
              {order.status === "reserved" && order.source === "store" && !order.saved_at && <small className="order-due">En proceso: sin guardar</small>}
              {order.status === "reserved" && <small className={days >= reminderDays && Number(order.paid) === 0 ? "order-due" : undefined}>{Number(order.paid) > 0 ? `Día ${days} · con abono, no vence` : days >= reminderDays ? `Lleva ${days} días: llama al cliente` : `Día ${days} de ${reservedDays}`}</small>}
              {order.status === "payment_rejected" && order.payment_due_at && <small className="order-due">Hasta el {shortDate(order.payment_due_at)}</small>}
              {undelivered && <small className="order-due">{undelivered.returned_at ? "Devuelto a la tienda" : "No se entregó"}: {attemptText(undelivered)}</small>}
            </span>
            <span className="order-total"><strong>{money(Number(order.total))}</strong><small>{order.units} {order.units === 1 ? "artículo" : "artículos"}</small>{Number(order.paid) > 0 && <small className="order-paid">{depositText(order)}</small>}</span>
          </summary>
          <p>{isTemporary(order) && <><span className="staff-pill">Dirección temporal</span> </>}{addressOf(order)}<br /><strong>Código:</strong> {order.customers.code} · <strong>Vendedora:</strong> {sellerOf(order)} · {order.wholesale ? "Por mayor" : "Al detalle"}{order.delivery_date && editable.includes(order.status) && <><br /><strong>Entrega aproximada:</strong> {longDay(order.delivery_date)}</>}{order.packages && <><br /><strong>Paquetes:</strong> {order.packages}{order.fragile_sheets > 0 && " · Frágil"}</>}{order.note && <><br /><strong>Nota:</strong> {order.note}</>}{order.status !== "reserved" && <><br /><strong>Pago:</strong> {paymentText(order)}</>}{chargesText(order) && <><br />{chargesText(order)}</>}{order.payment_reason && <><br /><strong>Motivo:</strong> {order.payment_reason}</>}{order.shipping_info && <><br /><strong>Envío:</strong> {order.shipping_info}</>}{noticeState(order)}</p>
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
              {inReview(order) && order.customer_order_payments.length > 0 && <button className="staff-button" type="button" onClick={() => seeVoucher(order)}>Revisar comprobante</button>}
              {isAdmin && undelivered && <button className="staff-button" type="button" onClick={() => setProof(order)}>{undelivered.returned_at ? "Decidir qué hacer" : "Ver por qué no se entregó"}</button>}
              {order.status === "payment_review" && !isAdmin && <small>Lo revisa administración.</small>}
              {canSell && order.status === "reserved" && <><button className="staff-button" type="button" onClick={() => { setNotice(""); setErrorMessage(""); setAccepting(order); }}>Confirmar</button><Link className="staff-button is-light" href={`/admin/pedidos/nuevo?cliente=${order.customer_id}`}>Editar</Link></>}
              {canPack && order.status === "confirmed" && <button className="staff-button" type="button" disabled={busy} onClick={() => void printSlips([order])}>Imprimir pre-factura</button>}
              {canPack && order.status === "collecting" && <button className="staff-button" type="button" onClick={() => prepare(order)}>Preparar</button>}
              {canPack && order.status === "preparing" && <button className="staff-button" type="button" onClick={() => prepare(order)}>Continuar</button>}
              {isAdmin && ((order.status === "packed" && order.delivery_method === "delivery") || order.status === "shipped" || order.status === "received") && <button className="staff-button" type="button" onClick={() => ask(order, "delivered")}>Facturar</button>}
              {isAdmin && order.status === "packed" && order.delivery_method === "agency" && <button className="staff-button" type="button" onClick={() => ask(order, "shipped")}>Envío</button>}
              {isAdmin && order.invoice_number && order.status === "delivered" && printInvoice}
              {canPack && order.status === "packed" && <button className="staff-button is-light" type="button" onClick={() => reprint([order])}>Reimprimir hojas</button>}
              {staff.isOwner && movable.includes(order.status) && <button className="staff-button is-light" type="button" onClick={() => { setNotice(""); setErrorMessage(""); setMoving([order]); }}>Cambiar estado</button>}
              <button className="staff-button is-light order-more" type="button" aria-expanded={menu === order.id} onClick={() => setMenu(menu === order.id ? null : order.id)}>{menu === order.id ? "Menos" : "Más"}</button>
            </>
          )}
        </div>
        {menu === order.id && !isConfirming && (
          <div className="order-menu">
              {isAdmin && order.delivery_method === "delivery" && assignable.includes(order.status) && (
                <select className="order-driver" aria-label={`Delivery del pedido ${order.number}`} disabled={busy} value={order.assigned_to ?? ""} onChange={(event) => void assign([order], event.target.value)}>
                  <option value="">Sin delivery</option>
                  {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.full_name}</option>)}
                </select>
              )}
              {isAdmin && editable.includes(order.status) && !order.dispatched_at && <button className="staff-button is-light" type="button" onClick={() => { setNotice(""); setEditing(order); }}>Editar pedido</button>}
              {isAdmin && (order.status === "reserved" || (order.delivery_method === "delivery" && assignable.includes(order.status))) && <OrderDeposits order={order} canEdit onChanged={() => void refresh()} />}
              {canSell && order.status === "reserved" && order.customers.phone && <button className="staff-button is-light" type="button" onClick={() => setSending(order)}>Enviar cuenta</button>}
              {!inReview(order) && order.customer_order_payments.length > 0 && <button className="staff-button is-light" type="button" onClick={() => seeVoucher(order)}>Ver comprobante</button>}
              {isAdmin && hasProof(order) && !undelivered && <button className="staff-button is-light" type="button" onClick={() => setProof(order)}>Ver pruebas</button>}
              {isAdmin && order.invoice_number && order.status !== "delivered" && printInvoice}
              {canPack && order.status === "collecting" && <button className="staff-button is-light" type="button" onClick={() => void printSlips([order])}>Reimprimir pre-factura</button>}
              {!staff.isOwner && canSell && order.status === "confirmed" && order.delivery_method === "delivery" && !order.from_web && <button className="staff-button is-light" type="button" onClick={() => ask(order, "reopened")}>Volver a apartado</button>}
              <button className="staff-button is-light" type="button" onClick={() => setHistory(order)}>Historial</button>
              {canSell && order.status === "reserved" && (isAdmin || Number(order.paid) === 0) && <button className="order-delete" type="button" onClick={() => ask(order, "voided")}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5" /></svg>Eliminar</button>}
              {order.status !== "reserved" && (isAdmin ? !closed.includes(order.status) && order.status !== "received" : canSell && order.status === "confirmed" && Number(order.paid) === 0) && <><button className="order-cancel" type="button" onClick={() => ask(order, "voided")}>Anular</button><button className="order-cancel" type="button" onClick={() => ask(order, "cancelled")}>Cancelar</button></>}
              {staff.isOwner && ["received", "delivered"].includes(order.status) && <button className="order-cancel" type="button" onClick={() => { setNotice(""); setRevoking(order); }}>Revocar factura</button>}
          </div>
        )}
      </li>
    );
  }

  const closedOpen = showClosed || (status !== null && closed.includes(status));
  const tab = (item: OrderStatus) => (
    <button key={item} type="button" aria-pressed={item === status} style={colorOf(item)} onClick={() => { if (!closed.includes(item)) setShowClosed(false); changeStatus(item); }}><StatusIcon status={item} /><span>{orderStatuses[item]}</span>{counts[item] ? <b>{counts[item]}</b> : null}</button>
  );
  const activeFilters = [filters.seller, filters.from, filters.to].filter(Boolean).length + (view === "items" ? 1 : 0);

  if (opened) return <AdminPrepare key={opened.id} id={opened.id} initial={opened} onBack={(next) => { setPreparing(null); changeStatus(next); }} onPacked={(order) => {
    setPreparing(null);
    setLoaded((current) => Object.fromEntries(Object.entries(current).map(([key, list]) => [key, list.filter((item) => item.id !== order.id)])));
    changeStatus("collecting");
    setNotice(`✓ Pedido ${order.number} empacado. Si necesitas sus hojas otra vez, búscalo en Empacado y pulsa Reimprimir hojas.`);
    setPrinting({ kind: "package", orders: [order] });
    window.scrollTo(0, 0);
  }} />;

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
      <div className="order-tabs is-status" role="group" aria-label="Estado de los pedidos">
        {tabs.filter((item) => !closed.includes(item)).map(tab)}
        {tabs.some((item) => closed.includes(item)) && <button className="is-closed" type="button" aria-expanded={closedOpen} onClick={() => setShowClosed(!closedOpen)}>Cerrados<span aria-hidden="true">{closedOpen ? "▴" : "▾"}</span></button>}
        {closedOpen && tabs.filter((item) => closed.includes(item)).map(tab)}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {removed && <UndoRemoval key={removed.at} order={removed.id} onUndone={(text) => { setRemoved(null); setNotice(text); void refresh(); }} />}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {rejected && rejectedMessage && (
        <div className="staff-card order-selection" role="status">
          <span>Pago del pedido {rejected.number} rechazado. El cliente verá el aviso al entrar a la web y tiene 24 horas.</span>
          {rejected.phone && <a className="staff-button" href={`https://wa.me/1${rejected.phone}?text=${encodeURIComponent(rejectedMessage)}`} target="_blank" rel="noreferrer">Avisar por WhatsApp</a>}
        </div>
      )}

      <section className="staff-card">
        <div className="order-search">
          <input type="search" aria-label="Buscar pedidos" placeholder="Buscar por número, cliente o teléfono" value={filters.text} onChange={(event) => setFilters({ ...filters, text: event.target.value })} />
          <select aria-label="Ruta" value={filters.route} onChange={(event) => setFilters({ ...filters, route: event.target.value })}><option value="">Todas las rutas</option>{options([...(orders ?? []).map(routeOf), ...(filters.route ? [filters.route] : [])]).map((route) => <option key={route}>{route}</option>)}</select>
          <button className="staff-button is-light" type="button" aria-expanded={showFilters} onClick={() => setShowFilters(!showFilters)}>Filtros{activeFilters > 0 && ` (${activeFilters})`}</button>
        </div>
        <div className="order-origins" role="group" aria-label="Dónde se hizo el pedido">
          {origins.map((item) => <button key={item.key} className={item.key ? `is-${item.key}` : undefined} type="button" aria-pressed={origin === item.key} onClick={() => { setOrigin(item.key); setSelected(new Set()); }}>{item.label}<b>{matching.filter(item.includes).length}</b></button>)}
        </div>
        {showFilters && <div className="order-filters">
          <label>Ordenar<select value={sort} onChange={(event) => { const next = event.target.value as Sort; setSort(next); window.localStorage.setItem(sortKey, next); }}>{Object.entries(sorts).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
          <label>Vendedora<select value={filters.seller} onChange={(event) => setFilters({ ...filters, seller: event.target.value })}><option value="">Todas</option>{options((orders ?? []).map(sellerOf)).map((seller) => <option key={seller}>{seller}</option>)}</select></label>
          <label>Desde<input type="date" value={filters.from} max={filters.to || undefined} onChange={(event) => setFilters({ ...filters, from: event.target.value })} /></label>
          <label>Hasta<input type="date" value={filters.to} min={filters.from || undefined} onChange={(event) => setFilters({ ...filters, to: event.target.value })} /></label>
          <label>Ver<select value={view} onChange={(event) => setView(event.target.value as typeof view)}><option value="orders">Por pedido</option><option value="items">Por artículo</option></select></label>
          <button className="staff-button is-light" type="button" onClick={() => { setFilters(emptyFilters); setOrigin(""); setView("orders"); }}>Limpiar filtros</button>
        </div>}

        {!orders && !errorMessage && <p>Cargando…</p>}
        {orders && visible.length === 0 && status && <p>{orders.length === 0 && !filters.from && !filters.to ? empties[status] : "Ningún pedido coincide con los filtros."}</p>}
        {canSelect && visible.length > 0 && (
          <div className={`order-selection order-bulk${chosen.length > 0 ? " is-on" : ""}`}>
            <label><input type="checkbox" checked={chosen.length === visible.length} ref={(box) => { if (box) box.indeterminate = chosen.length > 0 && chosen.length < visible.length; }} onChange={(event) => toggle(visible.map((order) => order.id), event.target.checked)} />{chosen.length === 0 ? `Seleccionar todos (${visible.length})` : <strong>{chosen.length} {chosen.length === 1 ? "elegido" : "elegidos"} · {money(chosen.reduce((total, order) => total + Number(order.total), 0))}</strong>}</label>
            {chosen.length === 0 && canPack && status === "confirmed" && (
              <div><button className="staff-button" type="button" disabled={busy} onClick={async () => { if (visible.length <= 3 || await askConfirm({ title: `¿Imprimir ${visible.length} pre-facturas?`, text: "Esos pedidos pasan a Recolectando.", confirm: "Imprimir" })) void printSlips(visible); }}>{visible.length === 1 ? "Imprimir la pre-factura" : `Imprimir las ${visible.length} pre-facturas`} y recolectar</button></div>
            )}
            {chosen.length > 0 && (
              <div>
                {bulk.status && <button className="staff-button" type="button" disabled={busy} onClick={() => { setNotice(""); setErrorMessage(""); setMoving(chosen); }}>Cambiar estado</button>}
                {bulk.slip && <button className={`staff-button${bulk.status ? " is-light" : ""}`} type="button" disabled={busy} onClick={() => void printSlips(chosen)}>{chosen.length === 1 ? "Imprimir pre-factura" : `Imprimir las ${chosen.length} pre-facturas`}</button>}
                {bulk.invoice && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => { const list = chosen.filter((order) => order.invoice_number); void logPrint(list, "invoice"); setPrinting({ kind: "slip", orders: list }); }}>{chosen.length === 1 ? "Imprimir factura" : `Imprimir las ${chosen.length} facturas`}</button>}
                {bulk.sheets && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => reprint(chosen)}>Reimprimir hojas</button>}
                {bulk.driver && chosen.every((order) => order.delivery_method === "delivery") && (
                  <select className="order-driver" aria-label="Asignar los elegidos a un delivery" disabled={busy} value="" onChange={(event) => void assign(chosen, event.target.value)}>
                    <option value="" disabled>Asignar a…</option>
                    {drivers.map((driver) => <option key={driver.id} value={driver.id}>{driver.full_name}</option>)}
                  </select>
                )}
              </div>
            )}
          </div>
        )}
        {view === "orders" && sort !== "route" ? visible.length > 0 && <section className="order-route"><header><h2>{sorts[sort]}</h2><span>{flat.length} {flat.length === 1 ? "pedido" : "pedidos"} · {money(flat.reduce((total, order) => total + Number(order.total), 0))}</span></header><ul>{flat.map(orderRow)}</ul></section> : view === "orders" ? routes.map((route) => {
          const group = visible.filter((order) => routeOf(order) === route);
          return (
            <section className="order-route" key={route}>
              <header>
                {canSelect && <input type="checkbox" aria-label={`Elegir toda la ruta ${route}`} checked={group.every((order) => selected.has(order.id))} onChange={(event) => toggle(group.map((order) => order.id), event.target.checked)} />}
                <h2>{route}</h2>
                <span>{group.length} {group.length === 1 ? "pedido" : "pedidos"} · {money(group.reduce((total, order) => total + Number(order.total), 0))}</span>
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
      {accepting && <ConfirmOrder order={accepting} onClose={() => { setAccepting(null); void refresh(); }} onDone={(text) => { setAccepting(null); changeStatus("confirmed"); setNotice(text); window.dispatchEvent(new Event("winkel-orders")); }} />}
      {moving && <ChangeStatus orders={moving} onClose={() => { setMoving(null); void refresh(); }} onDone={(next, text) => { setMoving(null); if (closed.includes(next)) setSelected(new Set()); else changeStatus(next); setNotice(text); void refresh(); }} />}
      {sending && <SendAccount order={sending} onClose={() => { setSending(null); void refresh(); }} />}
      {revoking && <RevokeInvoice order={revoking} onClose={() => setRevoking(null)} onDone={(text) => { setRevoking(null); setNotice(text); void refresh(); }} />}
      {editing && <EditOrder order={editing} onClose={() => setEditing(null)} onSaved={(text, hasRemoved) => { setEditing(null); setNotice(text); setRemoved(hasRemoved ? { id: editing.id, at: Date.now() } : null); void refresh(); }} />}
      {reprinting && <ReprintCode orders={reprinting} onClose={() => setReprinting(null)} onAllowed={() => reprint(reprinting, true)} />}
      {printing?.kind === "package" && <PackageJob orders={printing.orders} onDone={() => { setPrinting(null); void refresh(); }} />}
      {printing?.kind === "slip" && (
        <PrintJob kind="slip" onDone={() => { setPrinting(null); void refresh(); }}>
          {printing.orders.map((order) => <OrderSlip key={order.id} order={order} />)}
        </PrintJob>
      )}
    </>
  );
}
