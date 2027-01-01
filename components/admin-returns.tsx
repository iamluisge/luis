"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import ItemPhoto from "@/components/item-photo";
import ReturnForm from "@/components/return-form";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices } from "@/lib/ask-notices";
import { formatPhone } from "@/lib/dominican-republic";
import { invoiceName, itemName, shortDate } from "@/lib/orders";
import { returnDays, returnKinds, returnStates, waitsShipment, type ReturnRequest } from "@/lib/returns";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const spanish = (text: string, values: Record<string, string | number> = {}) => text.replace(/\{(\w+)\}/g, (_, key: string) => String(values[key] ?? ""));

/** Los artículos de una solicitud y, si es administración, el botón de recibirla. */
export function ReturnRow({ request, onChanged }: { request: ReturnRequest; onChanged: (notice: string) => void }) {
  const staff = useStaff();
  const toSend = waitsShipment(request);
  const [asking, setAsking] = useState<"receive" | "reject" | "cancel" | null>(null);
  const [reason, setReason] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function run(name: string, values: Record<string, unknown>, notice: string) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar la solicitud.", error);
      return setErrorMessage("No se pudo guardar. Recarga la página.");
    }
    setAsking(null);
    window.dispatchEvent(new Event("winkel-orders"));
    if (values.p_restock) void askOrderNotices();
    onChanged(notice);
  }

  return (
    <li className="return-row">
      <div>
        <strong>{returnKinds[request.kind]} N.º {request.number} · {request.customer}</strong> <span className={`staff-pill${request.status === "received" ? " is-done" : request.status === "rejected" ? " is-out" : request.status === "collected" ? "" : " is-route"}`}>{returnStates[request.status]}</span>
        <small>Factura {invoiceName(request.invoice_number)} · pedido el {shortDate(request.created_at)} {request.source === "web" ? "en la página web" : `por ${request.created_by_name}`}{request.phone && ` · ${formatPhone(request.phone)}`}</small>
        <ul>{request.items.map((item) => <li key={item.variant_id}><ItemPhoto variantId={item.variant_id} name={itemName(item)}>{item.collected ?? item.quantity} × {itemName(item)}</ItemPhoto>{item.collected !== null && item.collected < item.quantity && <small className="order-due">Había pedido {item.quantity}</small>}</li>)}</ul>
        {request.note && <small>Nota: {request.note}</small>}
        {request.status === "requested" && request.missed_at && <small className="order-due">El delivery fue el {shortDate(request.missed_at)} y no lo entregó.</small>}
        {request.status === "collected" && <small>Lo recogió {request.collected_by_name} el {shortDate(request.collected_at!)}</small>}
        {request.status === "received" && <small>Recibido el {shortDate(request.received_at!)} · {request.restocked ? "volvió a existencias" : "no volvió a existencias"}</small>}
        {request.status === "rejected" && <small className="order-due">No calificó el {shortDate(request.received_at!)}: {request.reject_reason}</small>}
        {toSend && <strong className="return-send">📦 {request.status === "rejected" ? "Devuélvele su artículo en el próximo envío" : "Envíale el cambio en el próximo envío"}</strong>}
        {request.sent_at && <small>{request.status === "rejected" ? "Se le devolvió su artículo" : "Se le envió el cambio"} el {shortDate(request.sent_at)}</small>}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      </div>
      <div className="order-actions">
        {asking === "receive" ? (
          <>
            <small>Revisa el artículo: ¿está intacto y sin usar?</small>
            <button className="staff-button" type="button" disabled={busy} onClick={() => void run("admin_review_return", { p_return: request.id, p_approved: true, p_restock: true }, "Aprobado. Las unidades volvieron a existencias.")}>Sí, aprobar</button>
            <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void run("admin_review_return", { p_return: request.id, p_approved: true, p_restock: false }, "Aprobado, sin volver a existencias.")}>Vino con defecto: aprobar sin volver a existencias</button>
            <button className="staff-button is-light" type="button" disabled={busy} onClick={() => setAsking("reject")}>No califica</button>
            <button className="staff-button is-light" type="button" onClick={() => setAsking(null)}>Volver</button>
          </>
        ) : asking === "reject" ? (
          <form className="return-reject" onSubmit={(event) => { event.preventDefault(); void run("admin_review_return", { p_return: request.id, p_approved: false, p_restock: false, p_reason: reason }, "Marcado como no califica. Hay que devolverle su artículo al cliente en el próximo envío."); }}>
            <label className="staff-field">¿Por qué no califica? El cliente lo verá.<input required autoFocus minLength={3} maxLength={300} placeholder="Ej.: está usado" value={reason} onChange={(event) => setReason(event.target.value)} /></label>
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Guardar</button><button className="staff-button is-light" type="button" onClick={() => setAsking("receive")}>Volver</button></div>
          </form>
        ) : asking === "cancel" ? (
          <><small>¿Cancelar esta solicitud?</small><button className="staff-button" type="button" disabled={busy} onClick={() => void run("cancel_return", { p_return: request.id }, `Solicitud ${request.number} cancelada.`)}>Sí</button><button className="staff-button is-light" type="button" onClick={() => setAsking(null)}>No</button></>
        ) : (
          <>{toSend && staff.role !== "delivery" && <button className="staff-button" type="button" disabled={busy} onClick={() => void run("mark_return_sent", { p_return: request.id }, `${returnKinds[request.kind]} ${request.number}: marcado como enviado.`)}>Ya se le envió</button>}{staff.role === "admin" && ["requested", "collected"].includes(request.status) && <button className="staff-button" type="button" onClick={() => setAsking("receive")}>Recibir y revisar</button>}{staff.role !== "delivery" && request.status === "requested" && <button className="order-cancel" type="button" onClick={() => setAsking("cancel")}>Cancelar</button>}</>
        )}
      </div>
    </li>
  );
}

function useReturns(customerId?: string) {
  const [requests, setRequests] = useState<ReturnRequest[] | null>(null);
  const [failed, setFailed] = useState(false);
  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("list_returns", { p_customer: customerId ?? null });
    if (error) reportBackground("No se pudieron cargar los cambios.", error);
    else setRequests(data as ReturnRequest[]);
    setFailed(Boolean(error));
  }, [customerId]);
  return { requests, failed, load };
}

/** En el pedido de un cliente: lo que va a mandar con el delivery. */
export function CustomerReturns({ customerId, name }: { customerId: string; name: string }) {
  const { requests, failed, load } = useReturns(customerId);
  const [adding, setAdding] = useState(false);
  useEffect(() => { void load(); }, [load]);
  useLive(["orders"], load);
  return (
    <section className="staff-card customer-returns">
      <header><h2>Cambios y devoluciones</h2><button className="staff-button is-light" type="button" onClick={() => setAdding(!adding)}>{adding ? "Cerrar" : `${name} va a enviar un artículo`}</button></header>
      {failed && <p className="staff-error" role="alert">No se pudieron cargar los cambios de este cliente.</p>}
      {[
        { title: "Manda esto en este pedido:", list: requests?.filter(waitsShipment) ?? [] },
        { title: "El delivery debe recoger esto al entregar el pedido:", list: requests?.filter((request) => !waitsShipment(request)) ?? [] },
      ].map(({ title, list }) => list.length > 0 && <div key={title}><p className="voucher-warning">{title}</p><ul className="return-list">{list.map((request) => <ReturnRow key={request.id} request={request} onChanged={() => void load()} />)}</ul></div>)}
      {adding && <ReturnForm customerId={customerId} t={spanish} onSaved={() => { setAdding(false); void load(); }} />}
    </section>
  );
}

export default function AdminReturns() {
  const staff = useStaff();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const { requests, failed, load } = useReturns();
  const [filter, setFilter] = useState("");
  const [notice, setNotice] = useState("");
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);
  useLive(["orders"], load, { on: canUse });
  if (!canUse) return <p>Tu puesto no tiene acceso a los cambios y devoluciones.</p>;

  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const visible = requests?.filter((request) => plain(`${request.number} ${request.customer} ${invoiceName(request.invoice_number)} ${request.phone ?? ""}`).includes(plain(filter.trim()))) ?? [];
  const open = visible.filter((request) => request.status === "requested" || request.status === "collected" || waitsShipment(request));
  const closed = visible.filter((request) => !open.includes(request));
  const changed = (text: string) => { setNotice(text); void load(); };
  return (
    <>
      <div className="staff-heading"><h1>Cambios y devoluciones</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      <section className="staff-card">
        <h2>Registrar una solicitud</h2>
        <p>El cliente tiene {returnDays} días desde que recibió la factura. Si lo pidió a tiempo, se puede recoger después.</p>
        <ReturnForm t={spanish} onSaved={(number) => { window.dispatchEvent(new Event("winkel-orders")); changed(`Solicitud ${number} registrada. Al delivery le saldrá cuando entregue el próximo pedido de ese cliente.`); }} />
      </section>
      <section className="staff-card">
        <label className="staff-field">Buscar<input type="search" placeholder="Cliente, factura o teléfono" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
        <h2>Pendientes</h2>
        {failed && <p className="staff-error" role="alert">No se pudieron cargar. Recarga la página.</p>}
        {!requests && !failed && <p>Cargando…</p>}
        {requests && open.length === 0 && <p>No hay cambios pendientes.</p>}
        <ul className="return-list">{open.map((request) => <ReturnRow key={request.id} request={request} onChanged={changed} />)}</ul>
        {closed.length > 0 && <details><summary>Ya terminados ({closed.length})</summary><ul className="return-list">{closed.map((request) => <ReturnRow key={request.id} request={request} onChanged={changed} />)}</ul></details>}
      </section>
    </>
  );
}
