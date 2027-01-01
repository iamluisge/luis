"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { ReturnRow } from "@/components/admin-returns";
import { DeliveryExpenseList, NewDeliveryExpense, type DeliveryExpense } from "@/components/delivery-expenses";
import { DeliveryDepositList, NewDeliveryDeposit, type DeliveryDeposit } from "@/components/delivery-deposits";
import ProofPhoto from "@/components/proof-photo";
import RevokeCollection, { loadRevoked, type Revoked } from "@/components/revoke-collection";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { attemptText, type Attempt } from "@/lib/deliveries";
import { invoiceName, money, shortDate } from "@/lib/orders";
import type { ReturnRequest } from "@/lib/returns";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Row = { id: string; number: number; invoice_number: number; collected_at: string; customer: string; payment_method: "cash" | "transfer" | "mixed"; cash: number; transfer: number; deposit: number; total: number };
type Settlement = { id: string; number: number; created_at: string; cash: number; expenses?: number; receipts?: DeliveryExpense[]; deposits?: number; slips?: DeliveryDeposit[]; received: number; note: string | null; created_by_name: string | null; rows: Row[] };
type Undelivered = { id: string; number: number; customer: string; total: number; packages?: number; dispatched?: boolean; attempt: Attempt | null };
type Report = { pending: Row[]; settlements: Settlement[]; undelivered: Undelivered[]; expenses?: DeliveryExpense[]; deposits?: DeliveryDeposit[]; returns: ReturnRequest[] };

/** Todo en centavos, para que no queden decimales sueltos. */
const minus = (one: number, other: number) => Math.round((one - other) * 100) / 100;
const methods = { cash: "Efectivo", transfer: "Transferencia", mixed: "Mixto" };
const sum = (rows: Row[], key: "cash" | "transfer" | "deposit" | "total") => Math.round(rows.reduce((total, row) => total + Number(row[key]) * 100, 0)) / 100;
// El día en República Dominicana, como "2026-12-26".
const dayOf = (date: string) => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date(date));

function Invoices({ rows, onRevoke }: { rows: Row[]; onRevoke?: (row: Row) => void }) {
  return (
    <div className="settlement-table">
      <table>
        <thead><tr><th>Factura</th><th>Cobrado</th><th>Cliente</th><th>Pago</th><th>Efectivo</th><th>Transferencia</th><th>Abonos antes</th><th>Total</th>{onRevoke && <th aria-label="Revocar" />}</tr></thead>
        <tbody>
          {rows.map((row) => (
            <tr key={row.id}>
              <td data-label="Factura"><strong>{invoiceName(row.invoice_number)}</strong><small>Pedido {row.number}</small></td>
              <td data-label="Cobrado">{shortDate(row.collected_at)}</td>
              <td data-label="Cliente">{row.customer}</td>
              <td data-label="Pago"><span className="staff-pill is-route">{Number(row.cash) === 0 && Number(row.transfer) === 0 ? "Pagado antes" : methods[row.payment_method]}</span></td>
              <td data-label="Efectivo"><strong>{money(Number(row.cash))}</strong></td>
              <td data-label="Transferencia">{money(Number(row.transfer))}</td>
              <td data-label="Abonos antes">{money(Number(row.deposit))}</td>
              <td data-label="Total">{money(Number(row.total))}</td>
              {onRevoke && <td className="settlement-revoke" data-label=""><button type="button" aria-label={`Revocar la factura ${invoiceName(row.invoice_number)} de ${row.customer}`} onClick={() => onRevoke(row)}>Revocar</button></td>}
            </tr>
          ))}
        </tbody>
        <tfoot><tr><td data-label="">Total · {rows.length} {rows.length === 1 ? "factura" : "facturas"}</td><td /><td /><td /><td data-label="Efectivo">{money(sum(rows, "cash"))}</td><td data-label="Transferencia">{money(sum(rows, "transfer"))}</td><td data-label="Abonos antes">{money(sum(rows, "deposit"))}</td><td data-label="Total">{money(sum(rows, "total"))}</td>{onRevoke && <td />}</tr></tfoot>
      </table>
    </div>
  );
}

/** Lo que cada delivery cobró y debe llevar a la tienda. */
export default function AdminSettlements() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const canUse = isAdmin || staff.role === "delivery";
  const [drivers, setDrivers] = useState<{ id: string; full_name: string }[]>([]);
  const [driver, setDriver] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [until, setUntil] = useState("");
  const [received, setReceived] = useState("");
  /** Si el delivery está entregando efectivo. Nulo hasta que se elige. */
  const [givesCash, setGivesCash] = useState<boolean | null>(null);
  const [note, setNote] = useState("");
  const [revoking, setRevoking] = useState<Row | null>(null);
  /** Facturas revocadas que el delivery todavía no ha explicado. */
  const [revoked, setRevoked] = useState<Revoked[]>([]);
  const [seen, setSeen] = useState<Undelivered | null>(null);
  /** Pedidos que el delivery está devolviendo, por confirmar. */
  const [receiving, setReceiving] = useState<Undelivered[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const lastRequest = useRef(0);
  /** Los recibos por revisar de todos los delivery. */
  const [toReview, setToReview] = useState<DeliveryExpense[]>([]);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name").eq("role", "delivery").order("full_name").then(({ data, error }) => {
      if (error) {
        reportBackground("No se pudieron cargar los delivery.", error);
        setErrorMessage("No se pudieron cargar los delivery. Recarga la página.");
      }
      setDrivers(data ?? []);
      if (data?.length === 1) setDriver(data[0].id);
    });
  }, [isAdmin, supabase]);

  const loadToReview = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const { data, error } = await supabase.rpc("delivery_expenses_to_review");
    if (error) reportBackground("No se pudieron cargar los recibos por revisar.", error);
    else setToReview(data as DeliveryExpense[]);
  }, [isAdmin, supabase]);
  useEffect(() => { void loadToReview(); }, [loadToReview]);

  const load = useCallback(async () => {
    if (!supabase || (isAdmin && !driver)) return;
    const request = ++lastRequest.current;
    const [{ data, error }, unexplained] = await Promise.all([supabase.rpc("delivery_report", { p_driver: driver || null }), loadRevoked(driver)]);
    if (request !== lastRequest.current) return;
    if (error) {
      reportBackground("No se pudo cargar el cuadre.", error);
      setErrorMessage("No se pudo cargar el cuadre. Recarga la página.");
    } else {
      setReport(data as Report);
      setRevoked(unexplained);
    }
  }, [driver, isAdmin, supabase]);

  useEffect(() => {
    if (canUse) void load();
  }, [canUse, load]);
  useLive(["deliveries", "orders"], () => { void load(); void loadToReview(); }, { on: canUse && !busy });

  // Mientras el delivery no diga qué pasó con lo revocado, mira cada poco si ya lo marcó.
  const waiting = revoked.length > 0;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [load, waiting]);

  if (!canUse) return <p>Tu puesto no tiene acceso a los cuadres.</p>;

  const pending = (report?.pending ?? []).filter((row) => !until || dayOf(row.collected_at) <= until);
  const cash = sum(pending, "cash");
  const approved = (report?.expenses ?? []).filter((expense) => expense.status === "approved");
  const unreviewed = (report?.expenses ?? []).filter((expense) => expense.status === "pending");
  /** Los que faltan por revisar ya le salen arriba a administración. */
  const receipts = isAdmin ? (report?.expenses ?? []).filter((expense) => expense.status !== "pending") : report?.expenses ?? [];
  const spent = Math.round(approved.reduce((total, expense) => total + Number(expense.amount) * 100, 0)) / 100;
  const deposits = report?.deposits ?? [];
  const confirmed = deposits.filter((deposit) => deposit.status === "approved");
  const unconfirmed = deposits.filter((deposit) => deposit.status === "pending");
  const deposited = Math.round(confirmed.reduce((total, deposit) => total + Number(deposit.amount) * 100, 0)) / 100;
  /** Lo que queda por entregar después de los gastos y los depósitos. En negativo, la tienda le debe al delivery. */
  const balance = minus(cash, spent + deposited);
  const due = Math.max(0, balance);
  /** Si ya lo depositó todo, no hay efectivo que recibir. */
  const cashNow = givesCash ?? (due > 0 ? null : false);
  const inHand = cashNow ? Number(received) : 0;
  const difference = cashNow === null || (cashNow && received.trim() === "") ? 0 : minus(inHand, due);
  const refresh = (text: string) => { setNotice(text); setErrorMessage(""); void load(); void loadToReview(); };

  /** Los que reportó como no entregados y todavía no ha devuelto. */
  const toReturn = report?.undelivered.filter((order) => order.attempt) ?? [];

  async function receive() {
    if (!supabase || !receiving) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_receive_undelivered", { p_driver: driver, p_orders: receiving.map((order) => order.id) });
    setBusy(false);
    if (error) {
      console.error("No se pudo recibir el pedido.", error);
      setErrorMessage(error.message.includes("WRONG_STATUS") ? "Algún pedido cambió. Pulsa Actualizar y revísalo otra vez." : "No se pudo guardar. Inténtalo otra vez.");
      // El aviso sale arriba y el botón está abajo: sin esto parece que no pasó nada.
      window.scrollTo({ top: 0 });
    } else setNotice(`${receiving.length === 1 ? `Pedido ${receiving[0].number} recibido` : `${receiving.length} pedidos recibidos`} en la tienda. Ya no ${receiving.length === 1 ? "está" : "están"} en la lista del delivery: decide en Pedidos si ${receiving.length === 1 ? "sale" : "salen"} otra vez o ${receiving.length === 1 ? "se cancela" : "se cancelan"}.`);
    setReceiving(null);
    window.dispatchEvent(new Event("winkel-orders"));
    await load();
  }

  async function close(event: FormEvent) {
    event.preventDefault();
    if (!supabase || pending.length === 0) return;
    if (cashNow === null) return setErrorMessage("Elige si estás recibiendo dinero en efectivo.");
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("admin_close_settlement", { p_driver: driver, p_orders: pending.map((row) => row.id), p_received: inHand, p_note: note, ...(approved.length > 0 ? { p_expenses: approved.map((expense) => expense.id) } : {}), ...(confirmed.length > 0 ? { p_deposits: confirmed.map((deposit) => deposit.id) } : {}) });
    setBusy(false);
    if (error) {
      console.error("No se pudo cerrar el cuadre.", error);
      setErrorMessage(error.message.includes("WRONG_STATUS") ? "Alguna factura o recibo cambió. Recarga la página y revísalo otra vez." : "No se pudo cerrar el cuadre. Inténtalo otra vez.");
      return;
    }
    setNotice(`Cuadre N.º ${data} cerrado. Sus pedidos quedaron facturados.`);
    setReceived("");
    setGivesCash(null);
    setNote("");
    window.dispatchEvent(new Event("winkel-orders"));
    await load();
  }

  return (
    <>
      <div className="staff-heading"><h1>{isAdmin ? "Cuadres de delivery" : "Mi cuadre"}</h1><button className="staff-button is-light" type="button" onClick={() => { void load(); void loadToReview(); }}>Actualizar</button></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {toReview.length > 0 && (
        <section className="staff-card">
          <h2>Recibos por revisar ({toReview.length})</h2>
          {!staff.isOwner && <p>Los aprueba o rechaza el administrador principal.</p>}
          <DeliveryExpenseList expenses={toReview} showDriver canReview={staff.isOwner} onChanged={refresh} />
        </section>
      )}
      {isAdmin && (
        <section className="staff-card settlement-filters">
          <label className="staff-field">Delivery<select value={driver} onChange={(event) => { setReport(null); setRevoked([]); setNotice(""); setErrorMessage(""); setReceived(""); setGivesCash(null); setDriver(event.target.value); }}><option value="" disabled>Elige el delivery</option>{drivers.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label>
          <label className="staff-field">Cobrado hasta (opcional)<input type="date" value={until} onChange={(event) => setUntil(event.target.value)} /></label>
        </section>
      )}
      {report && (
        <>
          <section className="staff-card">
            <div className="settlement-total">
              <span>{isAdmin ? "Debe entregar en efectivo" : "Debes entregar a la tienda"}<strong>{money(due)}</strong></span>
              {spent + deposited > 0 && <span>Cobrado en efectivo<strong>{money(cash)}</strong></span>}
              {spent > 0 && <span>Gastos aprobados<strong>− {money(spent)}</strong></span>}
              {deposited > 0 && <span>Depósitos confirmados<strong>− {money(deposited)}</strong></span>}
              <span>Por transferencia, ya confirmado<strong>{money(sum(pending, "transfer"))}</strong></span>
              <span>Entregados<strong>{pending.length}</strong></span>
              <span>Sin entregar<strong>{report.undelivered.length}</strong></span>
            </div>
            {balance < 0 && <p className="voucher-warning">Los gastos y depósitos confirmados pasan de lo cobrado: {isAdmin ? "la tienda le debe al delivery" : "la tienda te debe"} <strong>{money(-balance)}</strong>.</p>}
            {pending.length === 0 ? <p>No hay pedidos cobrados por entregar a la tienda.</p> : <Invoices rows={pending} onRevoke={isAdmin ? (row) => { setNotice(""); setErrorMessage(""); setRevoking(row); } : undefined} />}
            {waiting && <p className="voucher-warning" role="status">{isAdmin ? "Falta que el delivery marque en Mis entregas qué pasó con" : "Marca en Mis entregas qué pasó con"} {revoked.length === 1 ? "el pedido" : "los pedidos"} {revoked.map(({ number }) => `N.º ${number}`).join(", ")}: {revoked.length === 1 ? "su factura se revocó" : "sus facturas se revocaron"}.</p>}
          </section>
          {(!isAdmin || receipts.length + unreviewed.length > 0) && (
            <section className="staff-card">
              <h2>{isAdmin ? "Recibos del delivery" : "Mis recibos y gastos"}</h2>
              {!isAdmin && <p>Sube la foto del combustible o de cualquier compra de la ruta. Cuando administración la apruebe, se resta de lo que debes entregar.</p>}
              {receipts.length > 0 && <DeliveryExpenseList expenses={receipts} canReview={staff.isOwner} canRemove={!isAdmin} onChanged={refresh} />}
              {unreviewed.length > 0 && <p className="voucher-warning">{unreviewed.length === 1 ? "Hay 1 recibo" : `Hay ${unreviewed.length} recibos`} por revisar: todavía no se {unreviewed.length === 1 ? "resta" : "restan"}.</p>}
              {!isAdmin && <NewDeliveryExpense onSaved={refresh} />}
            </section>
          )}
          {(!isAdmin || deposits.length > 0) && (
            <section className="staff-card">
              <h2>{isAdmin ? "Depósitos del delivery" : "Mis depósitos"}</h2>
              {!isAdmin && <p>¿Depositaste el dinero en el banco? Sube la foto del depósito. Cuando administración lo confirme, se resta de lo que debes entregar.</p>}
              {deposits.length > 0 && <DeliveryDepositList deposits={deposits} canReview={isAdmin} canRemove={!isAdmin} onChanged={refresh} />}
              {unconfirmed.length > 0 && <p className="voucher-warning">{unconfirmed.length === 1 ? "Hay 1 depósito" : `Hay ${unconfirmed.length} depósitos`} por confirmar: todavía no se {unconfirmed.length === 1 ? "resta" : "restan"}.</p>}
              {!isAdmin && <NewDeliveryDeposit onSaved={refresh} />}
            </section>
          )}
          {report.returns.length > 0 && (
            <section className="staff-card">
              <h2>Artículos de devolución que {isAdmin ? "tiene el delivery" : "debes entregar en la tienda"}</h2>
              <ul className="return-list">{report.returns.map((request) => <ReturnRow key={request.id} request={request} onChanged={(text) => { setNotice(text); void load(); }} />)}</ul>
            </section>
          )}
          {report.undelivered.length > 0 && (
            <section className="staff-card">
              <h2>Pedidos sin entregar</h2>
              {report.undelivered.some((order) => !order.attempt) && <p className="voucher-warning">{isAdmin ? "Hay pedidos sin reportar por qué no se entregaron." : "Si no pudiste entregar alguno, márcalo como No entregado en Mis entregas."}</p>}
              <ul className="staff-list">
                {report.undelivered.map((order) => <li key={order.id}><span><strong>N.º {order.number} · {order.customer}</strong><small>{order.attempt ? `${attemptText(order.attempt)} · ${shortDate(order.attempt.created_at)}` : order.dispatched === false ? "Todavía en la tienda" : revoked.some((item) => item.order_id === order.id) ? "Factura revocada: falta que el delivery marque qué pasó" : "Sin reportar"}</small></span><span className="staff-row-buttons">{order.attempt?.photo_path && <button className="staff-button is-light" type="button" onClick={() => setSeen(order)}>Ver captura</button>}{isAdmin && (order.attempt || order.dispatched) && <button className="staff-button" type="button" disabled={busy} onClick={() => { setNotice(""); setReceiving([order]); }}>Recibido en la tienda</button>}</span></li>)}
              </ul>
              {isAdmin && toReturn.length > 1 && <button className="staff-button" type="button" disabled={busy} onClick={() => { setNotice(""); setReceiving(toReturn); }}>Recibir los {toReturn.length} no entregados</button>}
            </section>
          )}
          {isAdmin && pending.length > 0 && (
            <form className="staff-card staff-form" onSubmit={close}>
              <h2>Recibir el dinero y cerrar</h2>
              <div className="settlement-total">
                <span>Cobró en efectivo<strong>{money(cash)}</strong></span>
                {spent > 0 && <span>Gastos aprobados<strong>− {money(spent)}</strong></span>}
                <span>Depósitos confirmados<strong>− {money(deposited)}</strong></span>
                <span>Resta en efectivo<strong>{money(due)}</strong></span>
              </div>
              <fieldset className="cash-question"><legend>¿Estás recibiendo dinero en efectivo?</legend>
                <button type="button" aria-pressed={cashNow === true} onClick={() => { setErrorMessage(""); setGivesCash(true); }}>Sí</button>
                <button type="button" aria-pressed={cashNow === false} onClick={() => { setErrorMessage(""); setReceived(""); setGivesCash(false); }}>No</button>
              </fieldset>
              {cashNow && <label>¿Cuánto te da en efectivo? (RD$)<input autoFocus required type="number" inputMode="decimal" min={0.01} step="0.01" placeholder={String(due)} value={received} onChange={(event) => setReceived(event.target.value)} /></label>}
              <label>Nota (opcional)<input maxLength={500} placeholder="Por ejemplo: trae el resto mañana" value={note} onChange={(event) => setNote(event.target.value)} /></label>
              {balance < 0 && <p className="voucher-warning">No entrega nada: hay que darle <strong>{money(-balance)}</strong>.</p>}
              {difference !== 0 && <p className="order-due" role="status">{difference < 0 ? `Faltan ${money(-difference)}.` : `Sobran ${money(difference)}.`} Quedará anotado en el cuadre.</p>}
              {toReturn.length > 0 && <p className="voucher-warning">Antes de cerrar, confirma arriba que devolvió {toReturn.length === 1 ? "el pedido no entregado" : `los ${toReturn.length} pedidos no entregados`}.</p>}
              {waiting && <p className="voucher-warning">Antes de cerrar, el delivery debe marcar qué pasó con {revoked.length === 1 ? "el pedido revocado" : `los ${revoked.length} pedidos revocados`}. Si ya lo devolvió, pulsa arriba «Recibido en la tienda».</p>}
              {unconfirmed.length > 0 && <p className="voucher-warning">Antes de cerrar, confirma o rechaza arriba {unconfirmed.length === 1 ? "el depósito" : `los ${unconfirmed.length} depósitos`} del delivery.</p>}
              <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || cashNow === null || waiting || toReturn.length > 0 || unconfirmed.length > 0}>{busy ? "Guardando…" : "Cerrar cuadre"}</button></div>
            </form>
          )}
          {report.settlements.length > 0 && (
            <section className="staff-card">
              <h2>Cuadres anteriores</h2>
              {report.settlements.map((settlement) => {
                const gap = minus(Number(settlement.received), Math.max(0, minus(Number(settlement.cash), Number(settlement.expenses ?? 0) + Number(settlement.deposits ?? 0))));
                return (
                  <details className="settlement-past" key={settlement.id}>
                    <summary><strong>N.º {settlement.number}</strong><span>{shortDate(settlement.created_at)}</span><span>{money(Number(settlement.received))} recibidos{gap !== 0 && <small className="order-due">{gap < 0 ? `Faltaron ${money(-gap)}` : `Sobraron ${money(gap)}`}</small>}</span></summary>
                    <p>Lo recibió {settlement.created_by_name}.{settlement.note && ` Nota: ${settlement.note}`}</p>
                    <Invoices rows={settlement.rows} />
                    {(settlement.receipts ?? []).length > 0 && <><h3>Gastos restados: {money(Number(settlement.expenses))}</h3><DeliveryExpenseList expenses={settlement.receipts!} /></>}
                    {(settlement.slips ?? []).length > 0 && <><h3>Depósitos restados: {money(Number(settlement.deposits))}</h3><DeliveryDepositList deposits={settlement.slips!} /></>}
                  </details>
                );
              })}
            </section>
          )}
        </>
      )}
      {revoking && <RevokeCollection row={revoking} driver={drivers.find((item) => item.id === driver)?.full_name ?? "el delivery"} onClose={() => setRevoking(null)} onDone={(text) => { setRevoking(null); refresh(text); window.scrollTo({ top: 0, behavior: "smooth" }); }} />}
      {receiving && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="receive-title">
            <h2 id="receive-title">¿El delivery devolvió {receiving.length === 1 ? "este pedido" : "estos pedidos"}?</h2>
            <ul className="staff-list">{receiving.map((order) => <li key={order.id}><span>N.º {order.number} · {order.customer}</span>{order.packages && <strong>{order.packages} {order.packages === 1 ? "paquete" : "paquetes"}</strong>}</li>)}</ul>
            <p>Cuenta los paquetes antes de aceptar. Se le quitan al delivery y quedan en la tienda.</p>
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void receive()}>{busy ? "Guardando…" : "Sí, están en la tienda"}</button><button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={() => setReceiving(null)}>Volver</button></div>
          </div>
        </div>
      )}
      {seen?.attempt?.photo_path && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="attempt-title">
            <h2 id="attempt-title">Pedido N.º {seen.number} · {seen.customer}</h2>
            <p>{attemptText(seen.attempt)}<br />{shortDate(seen.attempt.created_at)}</p>
            <ProofPhoto path={seen.attempt.photo_path} alt="Prueba de que no se entregó" />
            <button className="staff-button is-light" type="button" autoFocus onClick={() => setSeen(null)}>Cerrar</button>
          </div>
        </div>
      )}
    </>
  );
}
