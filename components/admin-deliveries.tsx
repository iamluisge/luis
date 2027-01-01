"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import LocationRequests from "@/components/location-requests";
import { OffWayDialog, OnWayDialog, OnWayStrip } from "@/components/on-way";
import { loadRevoked, type Revoked } from "@/components/revoke-collection";
import RoutePlan from "@/components/route-plan";
import RoutesToValidate from "@/components/routes-to-validate";
import DangerNote from "@/components/danger-note";
import ItemPhoto from "@/components/item-photo";
import SignaturePad from "@/components/signature-pad";
import TripIcon from "@/components/trip-icon";
import { useLive } from "@/components/use-live";
import WriteCustomer from "@/components/write-customer";
import { askOrderNotices } from "@/lib/ask-notices";
import { reportBackground } from "@/lib/background-error";
import { attemptReasons, attemptText, mapsLink, outsideRoute, palace, savedStart, tripOrder, type AttemptReason, type Delivery } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { depositText, dueOf, invoiceName, itemName, money, shortDate } from "@/lib/orders";
import { returnKinds } from "@/lib/returns";
import { uploadNewVoucher, uploadProof, usedVoucher } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const loadFailed = "No se pudieron cargar tus entregas. Recarga la página.";

const plans: Record<Delivery["payment_method"], string> = { cash: "dijo que paga en efectivo", transfer: "dijo que paga por transferencia", mixed: "dijo que paga una parte por transferencia" };

type Delivered = { id: string; number: number; invoice_number: number; total: number; cash_collected: number | null; cash_given: number | null; collected_at: string; customer: string; phone: string | null };
type Action = "cash" | "transfer" | "failed";

export default function AdminDeliveries() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [amount, setAmount] = useState("");
  /** Lo que el cliente le dio en efectivo. */
  const [given, setGiven] = useState("");
  const [delivered, setDelivered] = useState<Delivered[]>([]);
  /** Facturas que administración revocó y falta decir qué pasó. */
  const [revoked, setRevoked] = useState<Revoked[]>([]);
  /** El que se acaba de entregar: se pregunta si le manda otra vez la factura. */
  const [finished, setFinished] = useState<{ id: string; number: number; invoice: number; customer: string; change: number; phone: string | null } | null>(null);
  const [sending, setSending] = useState("");
  /** A quién le va a avisar que sale de camino. */
  const [leaving, setLeaving] = useState<string | null>(null);
  /** Al que marcó por error. */
  const [mistaken, setMistaken] = useState<Delivery | null>(null);
  const [voucher, setVoucher] = useState<File | null>(null);
  const [signature, setSignature] = useState<File | null>(null);
  const [reason, setReason] = useState<AttemptReason | "">("");
  const [detail, setDetail] = useState("");
  // Lo que el cliente entrega de sus cambios: "id de la solicitud|opción" → cantidad.
  const [collected, setCollected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const canUse = staff.role === "delivery";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("my_deliveries");
    if (error) {
      reportBackground("No se pudieron cargar las entregas.", error);
      setErrorMessage(loadFailed);
    } else {
      // Lo que no ha validado y firmado no se detalla.
      setDeliveries(tripOrder((data as Delivery[]).filter((delivery) => delivery.dispatched !== false)));
      setErrorMessage((current) => current === loadFailed ? "" : current);
    }
    setRevoked(await loadRevoked());
    const { data: done, error: doneError } = await supabase.rpc("my_delivered_today");
    if (doneError) reportBackground("No se pudieron cargar los pedidos entregados hoy.", doneError);
    else setDelivered(done as Delivered[]);
  }, [supabase]);

  // Mientras un comprobante está en revisión, mira cada poco si ya lo confirmaron.
  const waiting = deliveries?.some((delivery) => delivery.pending_transfer !== null) ?? false;
  useEffect(() => {
    if (!canUse) return;
    void load();
    // Las ubicaciones de los clientes también van llegando solas.
    const timer = window.setInterval(() => void load(), waiting ? 15_000 : 30_000);
    return () => window.clearInterval(timer);
  }, [canUse, load, waiting]);

  useLive(["orders", "deliveries"], load, { on: canUse && !busy });
  // Desde «Organizar ruta» se llega directo al pedido que tocó.
  const ready = deliveries !== null;
  useEffect(() => {
    if (ready && window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [ready]);

  const outside = useMemo(() => deliveries && outsideRoute(savedStart() ?? palace, deliveries), [deliveries]);

  if (!canUse) return <p>Esta pantalla es para los delivery.</p>;

  const canLeave = (delivery: Delivery) => delivery.status === "packed" && delivery.dispatched !== false && !delivery.attempt;
  const going = deliveries?.filter((delivery) => !delivery.attempt) ?? [];
  const toCollect = Math.round(going.reduce((total, delivery) => total + dueOf(delivery) * 100, 0)) / 100;
  const leavingTo = deliveries?.find((delivery) => delivery.id === leaving);
  /** El que toca ahora: ya vienen en el orden de la ruta. */
  const next = deliveries?.find(canLeave);
  const current = deliveries?.find((delivery) => delivery.id === open?.id);

  /** Manda por WhatsApp la factura al teléfono registrado del cliente. */
  async function sendInvoice(order: { id: string; number: number; customer: string }) {
    if (!supabase || sending) return;
    setSending(order.id);
    setNotice("");
    setErrorMessage("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/delivery-invoice", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ order: order.id }),
      });
      const result = await response.json() as { error?: string };
      if (!response.ok) throw new Error(result.error);
      setNotice(`Factura del pedido ${order.number} enviada a ${order.customer} por WhatsApp.`);
      setFinished(null);
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudo enviar la factura. Inténtalo otra vez.");
    }
    setSending("");
  }

  /** El cliente no pudo recibir en su turno: pasa al final, para entregarle cuando el delivery vuelva a pasar. */
  async function defer(delivery: Delivery, later: boolean) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("defer_delivery", { p_order: delivery.id, p_later: later });
    if (error) {
      console.error("No se pudo cambiar el turno de la entrega.", error);
      setErrorMessage("No se pudo cambiar el turno. Pulsa Actualizar e inténtalo otra vez.");
    } else {
      const following = later ? deliveries?.find((other) => other.id !== delivery.id && !other.deferred_at && !other.attempt) : undefined;
      setNotice(later ? `${delivery.customer} queda para el retorno.${following ? ` Ahora sigue ${following.customer}.` : ""}` : `${delivery.customer} volvió a su turno.`);
      await load();
      window.scrollTo({ top: 0, behavior: "smooth" });
    }
    setBusy(false);
  }

  function start(delivery: Delivery, action: Action) {
    setGiven("");
    setAmount(String(delivery.payment_method === "mixed" && Number(delivery.transfer_amount) > 0 ? delivery.transfer_amount : dueOf(delivery)));
    setVoucher(null);
    setSignature(null);
    setReason("");
    setDetail("");
    setCollected({});
    setNotice("");
    setErrorMessage("");
    setOpen({ id: delivery.id, action });
  }

  function fail(error: { message: string }) {
    console.error("No se pudo guardar la entrega.", error);
    setErrorMessage(error.message.includes("VOUCHER_USED") ? usedVoucher : error.message.includes("WRONG_STATUS") ? "Ese pedido cambió. Cierra y pulsa Actualizar."
      : error.message.includes("TRANSFER_IN_REVIEW") ? "Espera a que administración confirme la transferencia."
        : error.message.includes("CASH_SHORT") ? "El cliente debe pagar el total: no puedes poner menos." : error.message.includes("INVALID_TRANSFER") ? "La transferencia no puede ser mayor que lo que debe." : error.message.includes("PHOTO_REQUIRED") ? "Falta la foto o la firma. Tómalas otra vez." : error.message.includes("RETURN_PENDING") ? "Este cliente tiene un cambio por recoger. Cierra, pulsa Actualizar y escribe lo que te entregó." : "No se pudo guardar. Inténtalo otra vez.");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !current || !open) return;
    setBusy(true);
    setErrorMessage("");
    try {
      if (open.action === "transfer") {
        if (!voucher) return;
        const { error } = await supabase.rpc("submit_delivery_transfer", { p_order: current.id, p_amount: Number(amount), p_voucher: await uploadNewVoucher(voucher, Number(amount)) });
        if (error) return fail(error);
        setNotice(`Comprobante del pedido ${current.number} enviado. Espera a que administración lo confirme antes de entregar.`);
      } else if (open.action === "failed") {
        if (!voucher && !detail.trim()) return setErrorMessage("Sube la captura o escribe qué pasó.");
        const { error } = await supabase.rpc("report_undelivered", { p_order: current.id, p_reason: reason, p_detail: detail, p_photo: voucher ? await uploadProof(voucher) : null });
        if (error) return fail(error);
        setNotice(`Pedido ${current.number} marcado como no entregado. Devuélvelo a la tienda: cuando confirmen que lo recibieron, saldrá de tu lista.`);
      } else {
        // Si ya había algo pagado, la base de datos exige la foto y la firma.
        const prepaid = Number(current.paid) > 0;
        if (prepaid && (!voucher || !signature)) return setErrorMessage("Falta la foto del cliente con el pedido o su firma.");
        const due = dueOf(current);
        if (due > 0 && !(Number(given) >= due)) return setErrorMessage(`El cliente debe pagar ${money(due)}: no puedes poner menos.`);
        const { data, error } = await supabase.rpc("deliver_order", {
          p_order: current.id,
          p_given: due > 0 ? Number(given) : null,
          p_photo: prepaid ? await uploadProof(voucher!) : null,
          p_signature: prepaid ? await uploadProof(signature!) : null,
          p_returns: current.returns.length > 0 ? current.returns.flatMap((request) => request.items.map((item) => ({ return_id: request.id, variant_id: item.variant_id, quantity: Number(collected[`${request.id}|${item.variant_id}`]) }))) : null,
        });
        if (error) return fail(error);
        // Al entregar se factura: la factura le llega sola.
        void askOrderNotices();
        setFinished({ id: current.id, number: current.number, invoice: Number(data), customer: current.customer, change: due > 0 ? Math.round((Number(given) - due) * 100) / 100 : 0, phone: current.phone });
      }
      setOpen(null);
      await load();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo guardar. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <header className="trip-hero">
        <h1>Mis entregas</h1>
        <div className="trip-stats">
          <span><strong>{going.length}</strong>Por entregar</span>
          <span><strong>{delivered.length}</strong>Entregados hoy</span>
          <span className="is-wide"><strong>{money(toCollect)}</strong>Por cobrar</span>
        </div>
        {going.length + delivered.length > 0 && <div className="trip-progress" role="progressbar" aria-label="Entregas terminadas hoy" aria-valuemin={0} aria-valuemax={going.length + delivered.length} aria-valuenow={delivered.length}><i style={{ width: `${Math.round(delivered.length / (going.length + delivered.length) * 100)}%` }} /></div>}
        <nav aria-label="Mis entregas"><Link href="/admin/ruta">Organizar ruta</Link><Link href="/admin/cuadres">Mi cuadre</Link><button type="button" onClick={() => void load()}>Actualizar</button></nav>
      </header>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !open && !finished && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!deliveries && !errorMessage && <p>Cargando…</p>}
      {revoked.map((item) => {
        const delivery = deliveries?.find(({ id }) => id === item.order_id);
        return delivery && (
          <section className="staff-card trip-revoked" key={item.order_id} aria-label={`Factura revocada del pedido ${item.number}`}>
            <h2>¿Qué pasó con el pedido de {delivery.customer}?</h2>
            <p>Administración revocó la factura {invoiceName(item.invoice_number)} del pedido N.º {item.number}{Number(item.cash) > 0 && <> y quitó {money(Number(item.cash))} de tu cuadre</>}. Motivo: {item.reason}</p>
            <div>
              <button type="button" disabled={busy} onClick={() => start(delivery, "failed")}>No se entregó</button>
              <button type="button" disabled={busy} onClick={() => void defer(delivery, true)}>Lo entrego al retorno</button>
              <button type="button" disabled={busy} onClick={() => start(delivery, "cash")}>Sí lo entregué</button>
            </div>
          </section>
        );
      })}
      <OnWayStrip deliveries={deliveries} driver={staff.name} onChange={load} />
      <RoutesToValidate staffId={staff.id} refresh={deliveries} />
      {deliveries && <RoutePlan deliveries={deliveries} onChange={load} />}
      {deliveries && deliveries.length > 0 && <LocationRequests title="Ubicación de los clientes" deliveries={deliveries} onChange={load} />}
      {deliveries?.length === 0 && <p className="staff-card">No tienes pedidos firmados por entregar.</p>}
      {deliveries?.map((delivery, index) => {
        const due = dueOf(delivery);
        return (
          <section className={`trip-card ${index % 2 === 0 ? "is-blue" : "is-red"}`} id={delivery.id} key={delivery.id}>
            <header>
              <b className={`trip-number${delivery.position === null || delivery.attempt ? " is-plain" : ""}`} aria-label={delivery.position === null || delivery.attempt ? undefined : `Entrega número ${index + 1}`}>{delivery.position === null || delivery.attempt ? <TripIcon name="box" /> : index + 1}</b>
              <div><h2>{delivery.customer}</h2><p>N.º {delivery.number} · {delivery.route}</p></div>
              {index === 0 && delivery.position !== null && !delivery.attempt && <span className="trip-next">Sigue</span>}
            </header>
            <div className="trip-body">
            <div className="trip-money">
              <span>{due === 0 ? "Ya está pagado" : "Cobrar"}<strong>{due === 0 ? "No cobres nada" : money(due)}</strong></span>
              {delivery.packages && <span>{delivery.packages === 1 ? "Paquete" : "Paquetes"}<strong>{delivery.packages}</strong></span>}
            </div>
            <p className="trip-place"><TripIcon name="map" /><span>{delivery.address}{delivery.note && <><br /><strong>Nota:</strong> {delivery.note}</>}</span></p>
            {delivery.latitude !== null ? <span className="staff-pill is-done location-state">✓ Ubicación en el sistema</span> : <span className="staff-pill is-out location-state">Falta la ubicación{delivery.requested_at && ` · pedida el ${shortDate(delivery.requested_at)}`}</span>}
            {(due > 0 || Number(delivery.paid) > 0) && <p className="trip-pay">{due > 0 && `El cliente ${plans[delivery.payment_method]}.`}{Number(delivery.paid) > 0 && <> Total {money(Number(delivery.total))} · {depositText(delivery)}</>}</p>}
            <details>
              <summary>{delivery.units} {delivery.units === 1 ? "artículo" : "artículos"}</summary>
              <ul className="staff-list">
                {delivery.items.map((item) => <li key={item.variant_id}><ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto><span>{item.quantity} × {money(Number(item.unit_price))}</span></li>)}
              </ul>
            </details>
            {outside?.stops.some((stop) => stop.delivery.id === delivery.id) && <DangerNote><strong>Fuera de ruta</strong><span>Las demás entregas son para {outside.main}. Míralo en <Link href="/admin/ruta">Organizar ruta</Link> antes de salir.</span></DangerNote>}
            {delivery.fragile && <DangerNote sign="fragile"><strong>¡FRÁGIL!</strong><span>Lleva artículos que se rompen. Manéjalo con cuidado.</span></DangerNote>}
            {delivery.returns.length > 0 && <div className="voucher-warning"><strong>Recoge esto al entregar:</strong><ul>{delivery.returns.flatMap((request) => request.items.map((item) => <li key={`${request.id}${item.variant_id}`}>{item.quantity} × <ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto> · {returnKinds[request.kind].toLowerCase()} de la {invoiceName(request.invoice_number)}</li>))}</ul></div>}
            {delivery.pending_transfer !== null && <p className="voucher-warning" role="status">Transferencia de {money(Number(delivery.pending_transfer))} en revisión. No entregues hasta que administración la confirme.</p>}
            {delivery.rejected_reason !== null && delivery.pending_transfer === null && due > 0 && <p className="voucher-alert" role="alert"><strong>Administración rechazó la transferencia.</strong>{delivery.rejected_reason && ` Motivo: ${delivery.rejected_reason}.`} Sube otro comprobante o cobra en efectivo.</p>}

            {delivery.deferred_at && !delivery.attempt && <p className="voucher-warning" role="status"><strong>Entregar al retorno.</strong> No pudo recibir cuando le tocaba: entrégale cuando vuelvas a pasar.</p>}
            {delivery.attempt && <p className="voucher-warning" role="status"><strong>No entregado: devuélvelo a la tienda</strong>. Lo reportaste el {shortDate(delivery.attempt.created_at)}. {attemptText(delivery.attempt)}. Saldrá de tu lista cuando la tienda confirme que lo recibió. Si el cliente aparece antes, todavía puedes entregarlo.</p>}
            <div className="trip-main">
              {canLeave(delivery) && (delivery.on_way_at
                ? <button className="is-light" type="button" onClick={() => setMistaken(delivery)}><TripIcon name="back" />Me equivoqué, cancelar la salida</button>
                : <button type="button" onClick={() => setLeaving(delivery.id)}><TripIcon name="truck" />Salir de camino</button>)}
              {delivery.status !== "packed" ? <span className="staff-pill">Todavía se está preparando</span> : delivery.dispatched === false ? <Link href="/admin/despacho">Valida y firma para recibirlo</Link> : delivery.pending_transfer === null &&
                <button className="is-dark" type="button" onClick={() => start(delivery, "cash")}><TripIcon name="cash" />{due === 0 ? "Entregar pedido" : "Cobrar y entregar"}</button>}
            </div>
            <div className="trip-tiles">
              <a href={mapsLink(delivery)} target="_blank" rel="noreferrer"><TripIcon name="map" />Cómo llegar</a>
              <WriteCustomer delivery={delivery} />
              {canLeave(delivery) && delivery.pending_transfer === null && due > 0 && <button type="button" onClick={() => start(delivery, "transfer")}><TripIcon name="bank" />Pagó por transferencia</button>}
              {delivery.phone && <button type="button" disabled={sending !== ""} onClick={() => void sendInvoice(delivery)}><TripIcon name="invoice" />{sending === delivery.id ? "Enviando…" : "Enviar factura"}</button>}
              {canLeave(delivery) && <button type="button" disabled={busy} onClick={() => void defer(delivery, !delivery.deferred_at)}><TripIcon name="back" />{delivery.deferred_at ? "Volver a su turno" : "Entregar al retorno"}</button>}
              {canLeave(delivery) && <button className="is-no" type="button" onClick={() => start(delivery, "failed")}><TripIcon name="failed" />No entregado</button>}
            </div>
            </div>
          </section>
        );
      })}

      {delivered.length > 0 && (
        <section className="staff-card">
          <h2>Entregados hoy ({delivered.length})</h2>
          <ul className="contact-list delivered-list">
            {delivered.map((order) => (
              <li key={order.id}>
                <span><strong>N.º {order.number} · {order.customer}</strong><small>{invoiceName(order.invoice_number)} · {shortDate(order.collected_at)}</small></span>
                <span><strong>{Number(order.cash_collected) > 0 ? `Cobraste ${money(Number(order.cash_collected))}` : "Ya estaba pagado"}</strong>{Number(order.cash_given) > Number(order.cash_collected) && <small>Te dio {money(Number(order.cash_given))} y devolviste {money(Number(order.cash_given) - Number(order.cash_collected))}</small>}</span>
                <span className="order-actions"><span className="staff-pill is-done">✓ Entregado</span>{order.phone && <button className="staff-button is-light" type="button" disabled={sending !== ""} onClick={() => void sendInvoice(order)}>{sending === order.id ? "Enviando…" : "Enviar factura otra vez"}</button>}</span>
              </li>
            ))}
          </ul>
        </section>
      )}

      {mistaken && <OffWayDialog delivery={mistaken} driver={staff.name} onClose={() => setMistaken(null)} onChange={load} />}
      {leavingTo && !open && <OnWayDialog key={leavingTo.id} delivery={leavingTo} driver={staff.name} onClose={() => setLeaving(null)} onChange={load} />}

      {finished && !open && !leavingTo && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="finished-title">
            <h2 id="finished-title">✓ Pedido N.º {finished.number} entregado</h2>
            <p>{finished.customer} · Factura {invoiceName(finished.invoice)}</p>
            {finished.change > 0 && <p className="cash-change is-enough">Devuélvele al cliente <strong>{money(finished.change)}</strong></p>}
            {finished.phone ? <p>La factura le llega sola por WhatsApp en unos segundos. Si te dice que no le llegó, envíala otra vez.</p> : <p>Este cliente no tiene teléfono registrado: no se le puede enviar la factura.</p>}
            {next && <p className="voucher-good">Sigue <strong>{next.customer}</strong>, N.º {next.number}.</p>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons">
              {next && <button className="staff-button" type="button" disabled={sending !== ""} onClick={() => { setFinished(null); setErrorMessage(""); setLeaving(next.id); }}>🚚 Salir de camino al próximo</button>}
              {finished.phone && <button className="staff-button is-light" type="button" disabled={sending !== ""} onClick={() => void sendInvoice(finished)}>{sending ? "Enviando…" : "Enviar factura otra vez"}</button>}
              <button className={next ? "staff-button is-light" : "staff-button"} type="button" disabled={sending !== ""} onClick={() => { setFinished(null); setErrorMessage(""); }}>Terminar</button>
            </div>
          </div>
        </div>
      )}

      {current && open && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="deliver-title" onSubmit={submit}>
            <h2 id="deliver-title">{open.action === "failed" ? "No se entregó el" : open.action === "transfer" ? "Transferencia del" : dueOf(current) === 0 ? "Entregar" : "Cobrar"} pedido N.º {current.number}</h2>
            {open.action === "failed" ? <p>{current.customer}<br />{current.address}</p> : <p>{current.customer} · Total {money(Number(current.total))}{Number(current.paid) > 0 && <><br />Ya pagó {money(Number(current.paid))}</>}<br />{dueOf(current) === 0 ? <strong>No cobres nada.</strong> : <>Debe pagar <strong>{money(dueOf(current))}</strong></>}</p>}
            {open.action === "failed" ? (
              <>
                <label className="staff-field">¿Qué pasó?<select required value={reason} onChange={(event) => setReason(event.target.value as AttemptReason)}><option value="" disabled>Elige el motivo</option>{Object.entries(attemptReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
                <label className="staff-field">Captura o foto (opcional)<input type="file" accept="image/*" onChange={(event) => setVoucher(event.target.files?.[0] ?? null)} /></label>
                <p>Por ejemplo: la conversación con el cliente, las llamadas sin contestar o la puerta de la casa.</p>
                <label className="staff-field">Explica qué pasó{reason === "other" || !voucher ? "" : " (opcional)"}<textarea rows={3} required={reason === "other" || !voucher} maxLength={500} value={detail} onChange={(event) => setDetail(event.target.value)} /></label>
              </>
            ) : open.action === "transfer" ? (
              <>
                <label className="staff-field">Monto de la transferencia (RD$)<input required type="number" inputMode="decimal" min={0.01} max={dueOf(current)} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
                <label className="staff-field">Foto del comprobante<input required type="file" accept="image/*" onChange={(event) => setVoucher(event.target.files?.[0] ?? null)} /></label>
                {Number(amount) > 0 && Number(amount) < dueOf(current) && <p>El resto lo cobras en efectivo: <strong>{money(dueOf(current) - Number(amount))}</strong></p>}
                <p>Administración debe confirmarla antes de que entregues.</p>
              </>
            ) : (
              <>
                {dueOf(current) > 0 && (
                  <>
                    <label className="staff-field">¿Cuánto te dio el cliente? (RD$)<input autoFocus required type="number" inputMode="decimal" min={0} step="0.01" value={given} aria-describedby="cash-change" onChange={(event) => { setGiven(event.target.value); setErrorMessage(""); }} /></label>
                    <p id="cash-change" className={`cash-change${given === "" ? "" : Number(given) < dueOf(current) ? " is-short" : " is-enough"}`} role="status">
                      {given === "" ? <>Tiene que ser {money(dueOf(current))} o más.</>
                        : Number(given) < dueOf(current) ? <>Faltan <strong>{money(dueOf(current) - Number(given))}</strong>. No puedes poner menos del total.</>
                          : Number(given) > dueOf(current) ? <>Devuélvele al cliente <strong>{money(Number(given) - dueOf(current))}</strong></>
                            : <>Pago exacto: no tienes que devolver nada.</>}
                    </p>
                    <p>A tu cuadre se suman {money(dueOf(current))}.</p>
                  </>
                )}
                {current.returns.length > 0 && (
                  <fieldset className="return-form"><legend>¿Cuántos te entregó el cliente para cambio o devolución? Pon 0 si no te lo dio.</legend>
                    {current.returns.flatMap((request) => request.items.map((item) => {
                      const key = `${request.id}|${item.variant_id}`;
                      return <label key={key}><span>{itemName(item)}<small>Avisó que devuelve {item.quantity} · {invoiceName(request.invoice_number)}{request.note && ` · ${request.note}`}</small></span><input required type="number" inputMode="numeric" min={0} max={item.quantity} step={1} value={collected[key] ?? ""} onChange={(event) => setCollected({ ...collected, [key]: event.target.value })} /></label>;
                    }))}
                  </fieldset>
                )}
                {Number(current.paid) > 0 && (
                  <>
                    <p className="voucher-warning">Este pedido ya tenía dinero pagado: hacen falta la foto y la firma del cliente.</p>
                    <label className="staff-field">Foto del cliente con el pedido<input required type="file" accept="image/*" capture="environment" onChange={(event) => setVoucher(event.target.files?.[0] ?? null)} /></label>
                    <SignaturePad onChange={setSignature} />
                  </>
                )}
              </>
            )}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons">
              <button className="staff-button" type="submit" disabled={busy || (open.action === "cash" && ((dueOf(current) > 0 && !(Number(given) >= dueOf(current))) || (Number(current.paid) > 0 && (!voucher || !signature))))}>{busy ? "Guardando…" : open.action === "failed" ? "Marcar como no entregado" : open.action === "transfer" ? "Enviar comprobante" : dueOf(current) === 0 ? "Marcar como entregado" : "Facturar y entregar"}</button>
              <button className="staff-button is-light" type="button" onClick={() => { setOpen(null); setErrorMessage(""); }}>Volver</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
