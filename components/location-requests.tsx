"use client";

import { useState } from "react";
import { cleanDay, locationText, longestDay, maxLocationAsk, type Delivery } from "@/lib/deliveries";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** «2026-01-02» se lee «el viernes 2 de enero». */
const spokenDay = (date: string) => date ? `el ${new Intl.DateTimeFormat("es-DO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)).replace(",", "")}` : "";
const storeDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());
type When = "hoy" | "mañana" | "fecha" | "texto";

/** Quién ya mandó su ubicación y a quién le falta, para pedírsela por WhatsApp: máximo 5 cada vez. */
export default function LocationRequests({ title, deliveries, driver, onChange, onAsking }: { title: string; deliveries: Delivery[]; driver?: string; onChange: () => Promise<void>; /** Mientras confirma, no sale otro cuadro encima. */ onAsking?: (asking: boolean) => void }) {
  const supabase = getSupabaseBrowserClient();
  const [when, setWhen] = useState<When>(() => deliveries.some((delivery) => delivery.dispatched) ? "hoy" : "mañana");
  const [date, setDate] = useState("");
  const [dayText, setDayText] = useState("");
  const day = when === "fecha" ? spokenDay(date) : when === "texto" ? cleanDay(dayText) : when;
  const [asking, setAsking] = useState(false);
  /** A quiénes se les va a pedir la ubicación ahora: máximo 5 cada vez. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  // Lo reportado como no entregado vuelve a la tienda.
  const chosen = deliveries.filter((delivery) => !delivery.attempt);
  // Quien no ha mandado su ubicación sigue en la lista hasta que llegue: primero a quien todavía no se le ha pedido.
  const missing = chosen.filter((delivery) => delivery.latitude === null).sort((a, b) => (a.requested_at ?? "").localeCompare(b.requested_at ?? ""));
  const received = chosen.filter((delivery) => delivery.latitude !== null);
  const toAsk = missing.filter((delivery) => delivery.phone && picked.has(delivery.id)).slice(0, maxLocationAsk);

  function show(open: boolean) {
    setAsking(open);
    onAsking?.(open);
  }

  async function ask() {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/location-request", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ orders: toAsk.map((delivery) => delivery.id), driver: driver || null, day }),
      });
      const result = await response.json() as { sent?: number; error?: string };
      if (!response.ok) throw new Error(result.error);
      setPicked(new Set());
      setNotice(result.sent === 1 ? "Se está enviando 1 mensaje. La ubicación aparecerá aquí sola." : `${result.sent} mensajes en fila: salen de uno en uno. Las ubicaciones aparecerán aquí solas. Ya puedes elegir otros ${maxLocationAsk}.`);
      await onChange();
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudieron enviar los mensajes.");
    } finally {
      show(false);
      setBusy(false);
    }
  }

  // El WhatsApp de una sola persona, por si WhaTicket no está conectado o no le llegó.
  async function markAsked(delivery: Delivery) {
    if (!supabase) return;
    const { error } = await supabase.rpc("mark_location_requested", { p_orders: [delivery.id], p_driver: driver || null });
    if (error) console.error("No se pudo anotar la solicitud.", error);
    else await onChange();
  }

  if (chosen.length === 0) return null;
  return (
    <>
      <section className="staff-card">
        <h2>{title}</h2>
        <div className="location-count" role="status"><span className="is-in"><strong>{received.length}</strong>Ya está en el sistema</span><span className={missing.length > 0 ? "is-missing" : undefined}><strong>{missing.length}</strong>Falta la ubicación</span></div>
        {notice && <p className="voucher-good" role="status">{notice}</p>}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {missing.length > 0 && <div className="route-choose">
          <label>¿Cuándo entregas?<select value={when} onChange={(event) => setWhen(event.target.value as When)}><option value="hoy">Hoy</option><option value="mañana">Mañana</option><option value="fecha">Elegir un día</option><option value="texto">Escribirlo yo</option></select></label>
          {when === "fecha" && <label>¿Qué día?<input type="date" min={storeDate()} value={date} onChange={(event) => setDate(event.target.value)} /></label>}
          {when === "texto" && <label className="is-wide">Escríbelo como lo leerá el cliente<input type="text" maxLength={longestDay} placeholder="Por ejemplo: el viernes en la tarde" value={dayText} onChange={(event) => setDayText(event.target.value)} /></label>}
        </div>}
        {missing.length > 0 && (when === "fecha" || when === "texto") && <p role="status">{day ? <>El cliente leerá: «Tu pedido sale para entrega <strong>{day}</strong>».</> : when === "fecha" ? "Elige el día." : "Escribe cuándo entregas, sin enlaces."}</p>}
        {missing.length > 0 && <>
          <h3 className="ask-heading">Falta la ubicación ({missing.length})</h3>
          <p>Elige hasta {maxLocationAsk} clientes cada vez, para que WhatsApp no bloquee el número. Cuando envíes, eliges otros {maxLocationAsk}. Cada uno sigue aquí hasta que llegue su ubicación.</p>
          <ul className="ask-list">
            {missing.map((delivery) => {
              const on = toAsk.includes(delivery);
              return (
                <li key={delivery.id}><label>
                  <input type="checkbox" checked={on} disabled={busy || !delivery.phone || (!on && toAsk.length >= maxLocationAsk)} onChange={() => setPicked(new Set(on ? toAsk.filter((other) => other !== delivery).map(({ id }) => id) : [...toAsk.map(({ id }) => id), delivery.id]))} />
                  <span><strong>{delivery.customer} · N.º {delivery.number}</strong><small>{!delivery.phone ? "No tiene teléfono registrado" : delivery.requested_at ? `Pedida el ${shortDate(delivery.requested_at)}. Todavía no la manda.` : "No se le ha pedido"}</small></span>
                </label>{delivery.phone && <a href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(locationText(delivery.customer.split(" ")[0], delivery.number, day || "hoy", delivery.token))}`} target="_blank" rel="noreferrer" onClick={() => void markAsked(delivery)}>Pedirla desde mi WhatsApp</a>}</li>
              );
            })}
          </ul>
          <button className="staff-button ask-send" type="button" disabled={busy || !day || toAsk.length === 0} onClick={() => show(true)}>{toAsk.length === 0 ? "Elige los clientes" : `Pedir ubicación por WhatsApp (${toAsk.length} de ${maxLocationAsk})`}</button>
        </>}
        {received.length > 0 && <>
          <h3 className="ask-heading">Ya está en el sistema ({received.length})</h3>
          <ul className="ask-list is-done">{received.map((delivery) => <li key={delivery.id}><span aria-hidden="true">✓</span><strong>{delivery.customer} · N.º {delivery.number}</strong></li>)}</ul>
        </>}
      </section>
      {asking && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="ask-title">
            <h2 id="ask-title">Pedir la ubicación a {toAsk.length} {toAsk.length === 1 ? "cliente" : "clientes"}</h2>
            <p>Les llegará por WhatsApp:</p>
            <p className="voucher-good">{toAsk[0] && locationText(toAsk[0].customer.split(" ")[0], toAsk[0].number, day, "…")}</p>
            {toAsk.some((delivery) => delivery.requested_at) && <p className="voucher-warning">A {toAsk.filter((delivery) => delivery.requested_at).length} ya se les había pedido: recibirán el mensaje otra vez.</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void ask()}>{busy ? "Enviando…" : "Sí, enviar"}</button><button className="staff-button is-light" type="button" disabled={busy} autoFocus onClick={() => show(false)}>Volver</button></div>
          </div>
        </div>
      )}
    </>
  );
}
