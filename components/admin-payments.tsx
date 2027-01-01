"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { CodeDepositList, type CodeDeposit } from "@/components/code-deposits";
import { DeliveryDepositList, type DeliveryDeposit } from "@/components/delivery-deposits";
import PaymentReview, { rejectedText, type ReviewResult } from "@/components/payment-review";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices } from "@/lib/ask-notices";
import { dueOf, money, orderStatuses, shortDate, type OrderStatus } from "@/lib/orders";
import type { VoucherReading } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type State = "pending" | "approved" | "rejected";
type Payment = {
  id: string; order_id: string; kind: "voucher" | "cash_deposit" | "delivery_cash" | "store_cash"; state: State;
  amount: number; credited: number; created_at: string; reason: string | null;
  reference: string | null; image_hash: string | null; reading: VoucherReading | null; voucher_path: string | null;
  uploaded_by: string | null; uploaded_role: string; reviewed_at: string | null; reviewed_by: string | null; settled: boolean | null;
  number: number; source: "web" | "store"; order_status: OrderStatus; total: number; paid: number;
  code: string; customer: string; first_name: string; phone: string | null;
};
type Movement = { id: string; amount: number; kind: "excess" | "applied" | "returned" | "removed" | "adjusted"; note: string | null; created_at: string; created_by_name: string | null; order_number: number | null };
type Credit = { id: string; code: string; customer: string; phone: string | null; balance: number; movements: Movement[] };

const tabs = { pending: "Por confirmar", approved: "Confirmados", rejected: "Rechazados", credits: "Saldos a favor" };
type Tab = keyof typeof tabs;
const emptyTexts = { pending: "No hay pagos por confirmar.", approved: "Todavía no hay pagos confirmados.", rejected: "No hay pagos rechazados." };
const kinds: Record<Payment["kind"], string> = { voucher: "Transferencia", cash_deposit: "Abono en efectivo", delivery_cash: "Efectivo al entregar", store_cash: "Efectivo en la tienda" };
const movementNames: Record<Movement["kind"], string> = { excess: "Depositó de más", applied: "Aplicado", returned: "Volvió a su saldo", removed: "Se quitó el abono", adjusted: "Puesto a mano" };
const pageSize = 50;

function whoSent(payment: Payment) {
  if (payment.kind === "delivery_cash") return `Lo cobró ${payment.uploaded_by ?? "el delivery"} · ${payment.settled ? "entregado en su cuadre" : "falta entregarlo en su cuadre"}`;
  if (payment.kind === "store_cash") return "";
  if (payment.kind === "cash_deposit") return payment.uploaded_by ? `Lo puso ${payment.uploaded_by}` : "";
  return payment.uploaded_role === "customer" ? "Lo envió el cliente" : `Lo subió ${payment.uploaded_by ?? "un empleado"}${payment.uploaded_role === "delivery" ? " (delivery)" : ""}`;
}

/** Todo el dinero que entra, de la web y de la tienda, y lo que hay por confirmar. */
export default function AdminPayments() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [tab, setTab] = useState<Tab>("pending");
  const [source, setSource] = useState("");
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [payments, setPayments] = useState<{ count: number; amount: number; rows: Payment[] } | null>(null);
  const [credits, setCredits] = useState<Credit[] | null>(null);
  /** Lo que los delivery depositaron del efectivo que cobraron. */
  const [deposits, setDeposits] = useState<DeliveryDeposit[]>([]);
  /** Lo que depositaron los clientes para activar su código. */
  const [codes, setCodes] = useState<CodeDeposit[]>([]);
  const [open, setOpen] = useState<Payment | null>(null);
  const [notice, setNotice] = useState("");
  const [rejected, setRejected] = useState<{ phone: string | null; text: string } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  // Espera a que termine de escribir.
  useEffect(() => {
    const timer = window.setTimeout(() => { setSearch(text); setLimit(pageSize); }, 300);
    return () => window.clearTimeout(timer);
  }, [text]);

  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !isAdmin) return;
    const [{ data, error }, slips, paidCodes] = await Promise.all([
      tab === "credits"
        ? supabase.rpc("admin_credits", { p_search: search })
        : supabase.rpc("admin_payments", { p_state: tab, p_source: source || null, p_search: search, p_limit: limit }),
      tab === "credits" ? null : supabase.rpc("admin_delivery_deposits", { p_state: tab, p_search: search }),
      tab === "credits" ? null : supabase.rpc("admin_code_deposits", { p_state: tab, p_search: search }),
    ]);
    if (!isCurrent()) return;
    if (error) {
      reportBackground("No se pudieron cargar los pagos.", error);
      return setErrorMessage("No se pudieron cargar los pagos. Recarga la página.");
    }
    setErrorMessage("");
    if (tab === "credits") setCredits(data as Credit[]);
    else {
      setPayments(data as typeof payments);
      if (slips?.error) reportBackground("No se pudieron cargar los depósitos de los delivery.", slips.error);
      setDeposits(!slips || slips.error ? [] : slips.data as DeliveryDeposit[]);
      if (paidCodes?.error) reportBackground("No se pudieron cargar los depósitos para activar códigos.", paidCodes.error);
      setCodes(!paidCodes || paidCodes.error ? [] : paidCodes.data as CodeDeposit[]);
    }
  }, [isAdmin, limit, search, source, tab]);
  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => { active = false; };
  }, [load]);
  useLive(["orders", "deliveries", "customers"], load, { on: isAdmin });

  // Lo confirmado y lo rechazado llega por partes: el total completo solo se sabe de los pagos de los clientes y de lo que falta por confirmar.
  const total = tab === "credits" || !payments ? null
    : tab !== "pending" ? { count: payments.count, amount: Number(payments.amount) }
      : { count: payments.count + codes.length + deposits.length, amount: [payments, ...codes, ...deposits].reduce((sum, { amount }) => sum + Number(amount), 0) };

  if (!isAdmin) return <p>Solo administración puede ver los pagos.</p>;

  function choose(next: Tab) {
    setTab(next);
    setLimit(pageSize);
    setPayments(null);
    setCredits(null);
    setDeposits([]);
    setCodes([]);
    setNotice("");
    setRejected(null);
  }

  function reviewed(payment: Payment, { approved, reason, excess }: ReviewResult) {
    setOpen(null);
    setNotice(approved
      ? `Pago del pedido ${payment.number} confirmado${payment.order_status === "packed" ? ": el delivery ya puede entregarlo" : ": pasó a Confirmado"}.${excess > 0 ? ` ${money(excess)} quedaron como saldo a favor de ${payment.customer}.` : ""}`
      : `Pago del pedido ${payment.number} rechazado.`);
    setRejected(!approved && payment.order_status !== "packed" ? { phone: payment.phone, text: rejectedText(payment.first_name, payment.number, reason) } : null);
    window.dispatchEvent(new Event("winkel-orders"));
    if (approved) void askOrderNotices();
    void load();
  }

  return (
    <>
      <div className="staff-heading">
        <div><h1>Pagos y depósitos</h1><p className="staff-lead">Todo el dinero que entra, de la web y de la tienda.</p></div>
        {total && <p className="pay-total" role="status"><small>{tabs[tab]}</small><strong>{money(total.amount)}</strong><span>{total.count === 1 ? "1 pago" : `${total.count} pagos`}</span></p>}
      </div>
      <nav className="order-tabs" aria-label="Pagos">
        {(Object.keys(tabs) as Tab[]).map((key) => <button key={key} type="button" data-tone={key} aria-pressed={tab === key} onClick={() => choose(key)}>{tabs[key]}</button>)}
      </nav>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {rejected && <p className="staff-card">El cliente verá el motivo en la página web y tiene 24 horas para enviar otro comprobante.{rejected.phone && <> <a href={`https://wa.me/1${rejected.phone}?text=${encodeURIComponent(rejected.text)}`} target="_blank" rel="noreferrer">Avisarle por WhatsApp</a></>}</p>}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {tab !== "credits" && codes.length > 0 && (
        <section className="staff-card">
          <h2>Depósitos para activar códigos ({codes.length})</h2>
          <p>Es lo que pagan los clientes con el código cancelado. Al confirmarlo, el código se activa y se le avisa por WhatsApp.</p>
          <CodeDepositList deposits={codes} onChanged={(message) => { setNotice(message); setRejected(null); window.dispatchEvent(new Event("winkel-orders")); void load(); }} />
        </section>
      )}
      {tab !== "credits" && deposits.length > 0 && (
        <section className="staff-card">
          <h2>Depósitos de los delivery ({deposits.length})</h2>
          <p>Es el efectivo que ya cobraron a los clientes. Al confirmarlo, se resta de su cuadre.</p>
          <DeliveryDepositList deposits={deposits} showDriver canReview onChanged={(message) => { setNotice(message); setRejected(null); window.dispatchEvent(new Event("winkel-orders")); void load(); }} />
        </section>
      )}
      <section className="staff-card">
        {tab !== "credits" && deposits.length + codes.length > 0 && <h2>Pagos de los clientes</h2>}
        <div className="payment-filters">
          <label className="staff-field">Buscar<input type="search" autoComplete="off" placeholder={tab === "credits" ? "Nombre, código o teléfono" : "Cliente, código, pedido o referencia"} value={text} onChange={(event) => setText(event.target.value)} /></label>
          {tab !== "credits" && <label className="staff-field">Pedidos hechos en<select value={source} onChange={(event) => { setSource(event.target.value); setLimit(pageSize); }}><option value="">Todos</option><option value="web">Página web</option><option value="store">Sistema interno</option></select></label>}
        </div>
        {tab === "credits" ? (
          <>
            <p>El saldo se descuenta solo cuando el cliente confirma su próximo pedido. Para ponerle saldo a otro cliente, búscalo.</p>
            {!credits && !errorMessage && <p role="status">Cargando…</p>}
            {credits?.length === 0 && <p>{search ? "No hay clientes con ese nombre." : "Ningún cliente tiene saldo a favor."}</p>}
            {credits && credits.length > 0 && <ul className="payment-list">{credits.map((credit) => <CreditRow key={credit.id} credit={credit} onChanged={(message) => { setNotice(message); void load(); }} />)}</ul>}
          </>
        ) : (
          <>
            {!payments && !errorMessage && <p role="status">Cargando…</p>}
            {payments?.count === 0 && <p>{search || source ? "Ningún pago coincide con la búsqueda." : emptyTexts[tab]}</p>}
            {payments && payments.count > 0 && <p>{payments.count === 1 ? "1 pago" : `${payments.count} pagos`} · <strong>{money(Number(payments.amount))}</strong></p>}
            <ul className="payment-list">
              {payments?.rows.map((payment) => (
                <li key={`${payment.kind}-${payment.id}`}>
                  <span className="payment-amount"><strong>{money(Number(payment.amount) + Number(payment.credited))}</strong><small>{kinds[payment.kind]}</small></span>
                  <span><strong>{payment.customer}</strong><small>{payment.code} · Pedido N.º {payment.number} · {payment.source === "web" ? "Página web" : "Sistema interno"} · {orderStatuses[payment.order_status]}</small></span>
                  <span>
                    {shortDate(payment.created_at)}
                    <small>{[whoSent(payment), payment.reference && `Ref. ${payment.reference}`].filter(Boolean).join(" · ")}</small>
                    {payment.kind === "voucher" && payment.state !== "pending" && payment.reviewed_by && <small>Lo revisó {payment.reviewed_by}</small>}
                    {payment.state === "rejected" && payment.reason && <small className="order-due">{payment.reason}</small>}
                    {Number(payment.credited) > 0 && <small className="order-paid">{money(Number(payment.credited))} quedaron a su favor</small>}
                  </span>
                  <span className="payment-actions">{payment.voucher_path
                    ? <button className={`staff-button${payment.state === "pending" ? "" : " is-light"}`} type="button" onClick={() => { setNotice(""); setRejected(null); setOpen(payment); }}>{payment.state === "pending" ? "Revisar" : "Ver comprobante"}</button>
                    : payment.kind === "delivery_cash" && !payment.settled && <Link className="staff-button is-light" href="/admin/cuadres">Ver cuadres</Link>}</span>
                </li>
              ))}
            </ul>
            {payments && payments.rows.length < payments.count && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
          </>
        )}
      </section>
      {open?.voucher_path && (
        <PaymentReview
          key={open.id}
          order={{ id: open.order_id, number: open.number, status: open.order_status, due: dueOf(open), firstName: open.first_name }}
          payment={{ id: open.id, amount: open.amount, voucher_path: open.voucher_path, status: open.state === "pending" ? "submitted" : open.state, reference: open.reference, image_hash: open.image_hash, reading: open.reading }}
          canReview={open.state === "pending"}
          details={<>Cliente: <strong>{open.customer}</strong> · {open.code}<br />{whoSent(open)}</>}
          onClose={() => setOpen(null)}
          onDone={(result) => reviewed(open, result)}
        />
      )}
    </>
  );
}

function CreditRow({ credit, onChanged }: { credit: Credit; onChanged: (message: string) => void }) {
  const [action, setAction] = useState<"add" | "remove" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const balance = Number(credit.balance);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_adjust_credit", { p_customer: credit.id, p_amount: action === "add" ? Number(amount) : -Number(amount), p_note: note });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el saldo.", error);
      return setErrorMessage(error.message.includes("CREDIT_SPENT") ? "El cliente no tiene tanto saldo a favor." : "No se pudo cambiar el saldo. Inténtalo otra vez.");
    }
    setAction(null);
    setAmount("");
    setNote("");
    onChanged(`Saldo de ${credit.customer} actualizado.`);
  }

  return (
    <li>
      <span className="payment-amount"><strong>{money(balance)}</strong><small>a su favor</small></span>
      <span><strong>{credit.customer}</strong><small>{credit.code}</small></span>
      <span>
        {credit.movements.length > 0 && (
          <details><summary>Ver movimientos</summary>
            <ul>{credit.movements.map((movement) => <li key={movement.id}><strong>{Number(movement.amount) > 0 ? "+" : "−"}{money(Math.abs(Number(movement.amount)))}</strong> {movementNames[movement.kind]}{movement.order_number && ` · Pedido N.º ${movement.order_number}`}{movement.note && ` · ${movement.note}`}<small>{shortDate(movement.created_at)}{movement.created_by_name && ` · ${movement.created_by_name}`}</small></li>)}</ul>
          </details>
        )}
      </span>
      <span className="payment-actions">
        <button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setAction(action === "add" ? null : "add"); }}>Poner saldo</button>
        {balance > 0 && <button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setAction(action === "remove" ? null : "remove"); }}>Se lo devolví</button>}
      </span>
      {action && (
        <form className="payment-credit-form" onSubmit={(event) => void save(event)}>
          <label className="staff-field">{action === "add" ? "Monto a su favor (RD$)" : "Monto devuelto (RD$)"}<input autoFocus required type="number" inputMode="decimal" min={0.01} max={action === "remove" ? balance : undefined} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <label className="staff-field">{action === "add" ? "¿Por qué?" : "¿Cómo se lo devolviste?"}<input required minLength={3} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
          {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        </form>
      )}
    </li>
  );
}
