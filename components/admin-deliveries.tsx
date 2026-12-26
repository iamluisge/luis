"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import ItemPhoto from "@/components/item-photo";
import SignaturePad from "@/components/signature-pad";
import { reportBackground } from "@/lib/background-error";
import { attemptReasons, attemptText, mapsLink, type AttemptReason, type Delivery } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { depositText, dueOf, invoiceName, itemName, money, shortDate } from "@/lib/orders";
import { returnKinds } from "@/lib/returns";
import { uploadProof, uploadVoucher } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const loadFailed = "No se pudieron cargar tus entregas. Recarga la página.";

const plans: Record<Delivery["payment_method"], string> = { cash: "dijo que paga en efectivo", transfer: "dijo que paga por transferencia", mixed: "dijo que paga una parte por transferencia" };

type Action = "cash" | "transfer" | "failed";

export default function AdminDeliveries() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  const [open, setOpen] = useState<{ id: string; action: Action } | null>(null);
  const [amount, setAmount] = useState("");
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
      setDeliveries(data as Delivery[]);
      setErrorMessage((current) => current === loadFailed ? "" : current);
    }
  }, [supabase]);

  // Mientras un comprobante está en revisión, mira cada poco si ya lo confirmaron.
  const waiting = deliveries?.some((delivery) => delivery.pending_transfer !== null) ?? false;
  useEffect(() => {
    if (!canUse) return;
    void load();
    if (!waiting) return;
    const timer = window.setInterval(() => void load(), 15_000);
    return () => window.clearInterval(timer);
  }, [canUse, load, waiting]);

  if (!canUse) return <p>Esta pantalla es para los delivery.</p>;

  const current = deliveries?.find((delivery) => delivery.id === open?.id);

  function start(delivery: Delivery, action: Action) {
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
    setErrorMessage(error.message.includes("WRONG_STATUS") ? "Ese pedido cambió. Cierra y pulsa Actualizar."
      : error.message.includes("TRANSFER_IN_REVIEW") ? "Espera a que administración confirme la transferencia."
        : error.message.includes("INVALID_TRANSFER") ? "La transferencia no puede ser mayor que lo que debe." : error.message.includes("PHOTO_REQUIRED") ? "Falta la foto o la firma. Tómalas otra vez." : error.message.includes("RETURN_PENDING") ? "Este cliente tiene un cambio por recoger. Cierra, pulsa Actualizar y escribe lo que te entregó." : "No se pudo guardar. Inténtalo otra vez.");
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !current || !open) return;
    setBusy(true);
    setErrorMessage("");
    try {
      if (open.action === "transfer") {
        if (!voucher) return;
        const { error } = await supabase.rpc("submit_delivery_transfer", { p_order: current.id, p_amount: Number(amount), p_voucher: await uploadVoucher(voucher) });
        if (error) return fail(error);
        setNotice(`Comprobante del pedido ${current.number} enviado. Espera a que administración lo confirme antes de entregar.`);
      } else if (open.action === "failed") {
        if (!voucher) return;
        const { error } = await supabase.rpc("report_undelivered", { p_order: current.id, p_reason: reason, p_detail: detail, p_photo: await uploadProof(voucher) });
        if (error) return fail(error);
        setNotice(`Prueba del pedido ${current.number} enviada. Devuelve el paquete a la tienda; administración decide si sale otra vez.`);
      } else {
        // Si ya había algo pagado, la base de datos exige la foto y la firma.
        const prepaid = Number(current.paid) > 0;
        if (prepaid && (!voucher || !signature)) return setErrorMessage("Falta la foto del cliente con el pedido o su firma.");
        const { data, error } = await supabase.rpc("deliver_order", {
          p_order: current.id,
          p_photo: prepaid ? await uploadProof(voucher!) : null,
          p_signature: prepaid ? await uploadProof(signature!) : null,
          p_returns: current.returns.length > 0 ? current.returns.flatMap((request) => request.items.map((item) => ({ return_id: request.id, variant_id: item.variant_id, quantity: Number(collected[`${request.id}|${item.variant_id}`]) }))) : null,
        });
        if (error) return fail(error);
        setNotice(`Pedido ${current.number} entregado. Factura ${invoiceName(Number(data))}.`);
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
      <div className="staff-heading"><h1>Mis entregas</h1><span className="staff-form-buttons"><Link className="staff-button" href="/admin/ruta">Organizar ruta</Link><Link className="staff-button is-light" href="/admin/cuadres">Mi cuadre</Link><button className="staff-button is-light" type="button" onClick={() => void load()}>Actualizar</button></span></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !open && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!deliveries && !errorMessage && <p>Cargando…</p>}
      {deliveries?.length === 0 && <p className="staff-card">No tienes pedidos por entregar.</p>}
      {deliveries?.map((delivery) => {
        const due = dueOf(delivery);
        return (
          <section className="staff-card delivery-card" key={delivery.id}>
            <header><h2>{delivery.position !== null && <b className="stop-number">{delivery.position}</b>}N.º {delivery.number} · {delivery.customer}</h2><span className="staff-pill is-route">{delivery.route}</span></header>
            <p>{delivery.address}{delivery.note && <><br /><strong>Nota:</strong> {delivery.note}</>}</p>
            <p>
              {due === 0 ? <strong>Ya está pagado: no cobres nada</strong> : <><strong>Cobrar {money(due)}</strong> · {plans[delivery.payment_method]}</>}
              {Number(delivery.paid) > 0 && <><br />Total {money(Number(delivery.total))} · {depositText(delivery)}</>}
              {delivery.packages && <><br />{delivery.packages} {delivery.packages === 1 ? "paquete" : "paquetes"}</>}
            </p>
            <details>
              <summary>{delivery.units} {delivery.units === 1 ? "artículo" : "artículos"}</summary>
              <ul className="staff-list">
                {delivery.items.map((item) => <li key={item.variant_id}><ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto><span>{item.quantity} × {money(Number(item.unit_price))}</span></li>)}
              </ul>
            </details>
            {delivery.fragile && <p className="voucher-warning"><strong>Lleva artículos frágiles.</strong> Manéjalo con cuidado.</p>}
            {delivery.returns.length > 0 && <div className="voucher-warning"><strong>Recoge esto al entregar:</strong><ul>{delivery.returns.flatMap((request) => request.items.map((item) => <li key={`${request.id}${item.variant_id}`}>{item.quantity} × <ItemPhoto variantId={item.variant_id} name={itemName(item)}>{itemName(item)}</ItemPhoto> · {returnKinds[request.kind].toLowerCase()} de la {invoiceName(request.invoice_number)}</li>))}</ul></div>}
            {delivery.pending_transfer !== null && <p className="voucher-warning" role="status">Transferencia de {money(Number(delivery.pending_transfer))} en revisión. No entregues hasta que administración la confirme.</p>}
            {delivery.rejected_reason !== null && delivery.pending_transfer === null && due > 0 && <p className="voucher-alert" role="alert"><strong>Administración rechazó la transferencia.</strong>{delivery.rejected_reason && ` Motivo: ${delivery.rejected_reason}.`} Sube otro comprobante o cobra en efectivo.</p>}
            {delivery.attempt && <p className="voucher-warning" role="status"><strong>Reportado como no entregado</strong> el {shortDate(delivery.attempt.created_at)}. {attemptText(delivery.attempt)}. Si el cliente aparece, todavía puedes entregarlo.</p>}
            <div className="staff-form-buttons">
              {delivery.status !== "packed" ? <span className="staff-pill">Todavía se está preparando</span> : delivery.pending_transfer === null && <>
                <button className="staff-button" type="button" onClick={() => start(delivery, "cash")}>{due === 0 ? "Entregar" : "Cobrar en efectivo y entregar"}</button>
                {due > 0 && <button className="staff-button is-light" type="button" onClick={() => start(delivery, "transfer")}>Pagó por transferencia</button>}
              </>}
              <a className="staff-button is-light" href={mapsLink(delivery)} target="_blank" rel="noreferrer">Cómo llegar</a>
              {delivery.phone && <a className="staff-button is-light" href={`tel:+1${delivery.phone}`}>Llamar {formatPhone(delivery.phone)}</a>}
              {delivery.status === "packed" && !delivery.attempt && <button className="order-cancel" type="button" onClick={() => start(delivery, "failed")}>No se pudo entregar</button>}
            </div>
          </section>
        );
      })}

      {current && open && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="deliver-title" onSubmit={submit}>
            <h2 id="deliver-title">{open.action === "failed" ? "No se entregó el" : open.action === "transfer" ? "Transferencia del" : dueOf(current) === 0 ? "Entregar" : "Cobrar"} pedido N.º {current.number}</h2>
            {open.action === "failed" ? <p>{current.customer}<br />{current.address}</p> : <p>{current.customer} · Total {money(Number(current.total))}{Number(current.paid) > 0 && <><br />Ya pagó {money(Number(current.paid))}</>}<br />{dueOf(current) === 0 ? <strong>No cobres nada.</strong> : <>Debe pagar <strong>{money(dueOf(current))}</strong></>}</p>}
            {open.action === "failed" ? (
              <>
                <label className="staff-field">¿Qué pasó?<select required value={reason} onChange={(event) => setReason(event.target.value as AttemptReason)}><option value="" disabled>Elige el motivo</option>{Object.entries(attemptReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
                <label className="staff-field">Foto de prueba<input required type="file" accept="image/*" onChange={(event) => setVoucher(event.target.files?.[0] ?? null)} /></label>
                <p>Por ejemplo: la puerta de la casa, las llamadas sin contestar o el mensaje del cliente.</p>
                <label className="staff-field">Detalle{reason === "other" ? "" : " (opcional)"}<input required={reason === "other"} maxLength={500} value={detail} onChange={(event) => setDetail(event.target.value)} /></label>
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
                {dueOf(current) > 0 && <p>Recibe en efectivo: <strong>{money(dueOf(current))}</strong>. Se suma a tu cuadre.</p>}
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
              <button className="staff-button" type="submit" disabled={busy || (open.action === "cash" && Number(current.paid) > 0 && (!voucher || !signature))}>{busy ? "Guardando…" : open.action === "failed" ? "Enviar prueba" : open.action === "transfer" ? "Enviar comprobante" : dueOf(current) === 0 ? "Entregado" : "Entregado y cobrado"}</button>
              <button className="staff-button is-light" type="button" onClick={() => { setOpen(null); setErrorMessage(""); }}>Volver</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
