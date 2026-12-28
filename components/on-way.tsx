"use client";

import { useEffect, useRef, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { arrivalMinutes, clockTime, mapsLink, offWayText, onWayText, placeOf, type Delivery, type Point } from "@/lib/deliveries";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Dónde está el teléfono ahora. No sale de aquí: solo sirve para calcular en cuánto llega. */
export function readHere(): Promise<Point> {
  const read = (precise: boolean) => new Promise<Point>((done, fail) => navigator.geolocation.getCurrentPosition(
    ({ coords }) => done({ lat: coords.latitude, lng: coords.longitude }), fail,
    { enableHighAccuracy: precise, timeout: precise ? 10_000 : 15_000, maximumAge: 60_000 },
  ));
  if (!navigator.geolocation) return Promise.reject(new Error("Sin GPS"));
  return read(true).catch((error: GeolocationPositionError) => error.code === error.PERMISSION_DENIED ? Promise.reject(error) : read(false));
}

const saveWay = (order: string, on: boolean, minutes: number | null = null) => getSupabaseBrowserClient()!.rpc("set_on_way", { p_order: order, p_on: on, p_minutes: minutes });

/** Los que estaban para el retorno antes de salir: si se cancela, vuelven a quedar así. */
const wereDeferred = new Set<string>();
/** Mientras se cancela no se guarda otra hora de llegada: volvería a marcarlo de camino. */
const cancelling = new Set<string>();
let saving: PromiseLike<unknown> = Promise.resolve();

async function cancelWay(order: string) {
  cancelling.add(order);
  await saving;
  const { error } = await saveWay(order, false);
  if (error) {
    cancelling.delete(order);
    throw error;
  }
  if (!wereDeferred.delete(order)) return;
  const { error: deferError } = await getSupabaseBrowserClient()!.rpc("defer_delivery", { p_order: order, p_later: true });
  if (deferError) console.error("No se pudo devolver al retorno.", deferError);
}

/** Marcó a ese cliente por error: se quita, y si ya le había avisado, le deja escrita la disculpa. */
export function OffWayDialog({ delivery, driver, onClose, onChange }: { delivery: Delivery; driver: string; onClose: () => void; onChange: () => Promise<void> }) {
  const [state, setState] = useState<"asking" | "busy" | "failed" | "done">("asking");
  async function cancel() {
    setState("busy");
    try {
      await cancelWay(delivery.id);
      await onChange();
      setState("done");
    } catch (error) {
      console.error("No se pudo cancelar la salida.", error);
      setState("failed");
    }
  }
  return (
    <div className="staff-dialog">
      <div role="alertdialog" aria-modal="true" aria-labelledby="off-title">
        {state === "done" ? <>
          <h2 id="off-title">✓ Salida cancelada</h2>
          <p>Ya no vas de camino a {delivery.customer}. El aviso también se quitó de su cuenta en la página.</p>
          {delivery.phone && <p>¿Ya le habías mandado el WhatsApp? Avísale que fue un error.</p>}
          <div className="staff-form-buttons">{delivery.phone && <a className="staff-button is-whatsapp" href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(offWayText(delivery.customer.split(" ")[0], driver, delivery.number))}`} target="_blank" rel="noreferrer">Avisarle del error</a>}<button className="staff-button is-light" type="button" onClick={onClose}>Listo</button></div>
        </> : <>
          <h2 id="off-title">¿Cancelar la salida a {delivery.customer}?</h2>
          <p>Úsalo si lo marcaste por error. El pedido N.º {delivery.number} sigue en tu lista y puedes elegir otro cliente.</p>
          {state === "failed" && <p className="staff-error" role="alert">No se pudo cancelar. Inténtalo otra vez.</p>}
          <div className="staff-form-buttons"><button className="staff-button is-danger" type="button" disabled={state === "busy"} onClick={() => void cancel()}>{state === "busy" ? "Cancelando…" : "Sí, cancelar la salida"}</button><button className="staff-button is-light" type="button" disabled={state === "busy"} autoFocus onClick={onClose}>Volver</button></div>
        </>}
      </div>
    </div>
  );
}

function NoticeLink({ delivery, driver, eta }: { delivery: Delivery; driver: string; eta: string | null }) {
  if (!delivery.phone) return null;
  return <a className="staff-button is-whatsapp" href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(onWayText(delivery.customer.split(" ")[0], driver, delivery.number, eta))}`} target="_blank" rel="noreferrer">Avisarle por WhatsApp</a>;
}

/** El delivery sale hacia un cliente: calcula en cuánto llega y le deja el mensaje escrito en su propio WhatsApp. */
export function OnWayDialog({ delivery, driver, onClose, onChange }: { delivery: Delivery; driver: string; onClose: () => void; onChange: () => Promise<void> }) {
  const [state, setState] = useState<"locating" | "blocked" | "ready" | "failed">("locating");
  const [eta, setEta] = useState<string | null>(null);
  const [turn, setTurn] = useState(0);
  const [mistaken, setMistaken] = useState(false);
  const latest = useRef({ delivery, onChange });
  latest.current = { delivery, onChange };

  async function leave(from: Point | null, active: () => boolean = () => true) {
    const place = placeOf(latest.current.delivery);
    const minutes = from && place ? arrivalMinutes(from, place) : null;
    cancelling.delete(latest.current.delivery.id);
    if (latest.current.delivery.deferred_at) wereDeferred.add(latest.current.delivery.id);
    const { error } = await saveWay(latest.current.delivery.id, true, minutes);
    if (!active()) return;
    if (error) {
      console.error("No se pudo marcar que va de camino.", error);
      return setState("failed");
    }
    setEta(minutes === null ? null : new Date(Date.now() + minutes * 60_000).toISOString());
    setState("ready");
    await latest.current.onChange();
  }

  useEffect(() => {
    let active = true;
    setState("locating");
    readHere().then((from) => active ? leave(from, () => active) : undefined, () => { if (active) setState("blocked"); });
    return () => { active = false; };
  }, [turn]);

  if (mistaken) return <OffWayDialog delivery={delivery} driver={driver} onClose={onClose} onChange={onChange} />;
  return (
    <div className="staff-dialog">
      <div role="dialog" aria-modal="true" aria-labelledby="way-title">
        <h2 id="way-title">{state === "ready" ? "Vas de camino a" : "Salir de camino a"} {delivery.customer}</h2>
        <p>Pedido N.º {delivery.number}<br />{delivery.address}</p>
        {state === "locating" && <p role="status">Calculando en cuánto llegas…</p>}
        {state === "blocked" && <>
          <p className="voucher-warning" role="alert">No se pudo leer tu ubicación. Actívala para decirle al cliente en cuánto llegas. Él nunca ve dónde estás.</p>
          <div className="staff-form-buttons"><button className="staff-button" type="button" onClick={() => setTurn((current) => current + 1)}>Intentar otra vez</button><button className="staff-button is-light" type="button" onClick={() => void leave(null)}>Salir sin decir el tiempo</button><button className="staff-button is-light" type="button" onClick={onClose}>Volver</button></div>
        </>}
        {state === "failed" && <>
          <p className="staff-error" role="alert">No se pudo guardar. Inténtalo otra vez.</p>
          <div className="staff-form-buttons"><button className="staff-button" type="button" onClick={() => setTurn((current) => current + 1)}>Intentar otra vez</button><button className="staff-button is-light" type="button" onClick={onClose}>Volver</button></div>
        </>}
        {state === "ready" && <>
          <p className="cash-change is-enough" role="status">{eta ? <>Llegas cerca de las <strong>{clockTime(eta)}</strong></> : "Sin tiempo estimado"}</p>
          {placeOf(delivery)?.exact === false && <p>El tiempo es aproximado: el cliente no ha mandado su ubicación.</p>}
          {delivery.phone ? <p>El mensaje ya está escrito: solo pulsa enviar en tu WhatsApp.</p> : <p className="voucher-warning">Este cliente no tiene teléfono registrado: no se le puede avisar.</p>}
          <div className="staff-form-buttons"><NoticeLink delivery={delivery} driver={driver} eta={eta} /><a className="staff-button is-light" href={mapsLink(delivery)} target="_blank" rel="noreferrer">Llevarme</a><button className="staff-button is-light" type="button" onClick={onClose}>Listo</button><button className="staff-button is-light" type="button" onClick={() => setMistaken(true)}>Me equivoqué de cliente</button></div>
        </>}
      </div>
    </div>
  );
}

/** Mientras va de camino, la hora de llegada se pone al día sola con la ubicación del teléfono. */
export function OnWayStrip({ deliveries, driver, onChange }: { deliveries: Delivery[] | null; driver: string; onChange: () => Promise<void> }) {
  const going = deliveries?.find((delivery) => delivery.on_way_at && !delivery.attempt);
  const [eta, setEta] = useState<string | null>(null);
  const [blocked, setBlocked] = useState(false);
  const [mistaken, setMistaken] = useState<Delivery | null>(null);
  const place = going ? placeOf(going) : null;
  const target = going?.id;
  const lat = place?.lat;
  const lng = place?.lng;

  useEffect(() => {
    setEta(null);
    setBlocked(false);
    if (!target || lat === undefined || lng === undefined || !navigator.geolocation) return;
    let saved = 0;
    const watch = navigator.geolocation.watchPosition(({ coords }) => {
      setBlocked(false);
      if (cancelling.has(target) || Date.now() - saved < 60_000) return;
      saved = Date.now();
      const minutes = arrivalMinutes({ lat: coords.latitude, lng: coords.longitude }, { lat, lng });
      setEta(new Date(Date.now() + minutes * 60_000).toISOString());
      saving = saveWay(target, true, minutes).then(({ error }) => { if (error) reportBackground("No se pudo poner al día la hora de llegada.", error); });
    }, (error) => { if (error.code === error.PERMISSION_DENIED) setBlocked(true); }, { enableHighAccuracy: true, maximumAge: 30_000 });
    return () => navigator.geolocation.clearWatch(watch);
  }, [lat, lng, target]);

  const mistake = mistaken && <OffWayDialog delivery={mistaken} driver={driver} onClose={() => setMistaken(null)} onChange={onChange} />;
  if (!going) return mistake;
  const shown = eta ?? going.eta_at ?? null;
  return (
    <>
    {mistake}
    <section className="staff-card on-way">
      <h2>🚚 Vas de camino a {going.customer}</h2>
      <p role="status">{shown ? <>Llegas cerca de las <strong>{clockTime(shown)}</strong> </> : null}{blocked ? "Activa la ubicación del teléfono para poner el tiempo al día." : "Con esta página abierta, el tiempo se pone al día solo. El cliente nunca ve dónde estás."}</p>
      <div className="staff-form-buttons"><NoticeLink delivery={going} driver={driver} eta={shown} /><a className="staff-button is-light" href={mapsLink(going)} target="_blank" rel="noreferrer">Llevarme</a><button className="staff-button is-light" type="button" onClick={() => setMistaken(going)}>Me equivoqué, cancelar</button></div>
    </section>
    </>
  );
}
