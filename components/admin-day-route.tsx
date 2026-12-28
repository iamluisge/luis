"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import LocationMap from "@/components/location-map";
import { reportBackground } from "@/lib/background-error";
import { inCountry, locationText, mapsLink, orderStops, parsePoint, placeOf, roadKm, routeLinks, stopsPerLink, type Delivery, type Point } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { dueOf, money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const loadFailed = "No se pudieron cargar las entregas. Recarga la página.";
type Start = Point & { name: string; day?: string };
// "Palacio Presidencial" no aparece con ese nombre en el buscador de mapas.
const palace: Start = { name: "Palacio Nacional, Santo Domingo", lat: 18.4746, lng: -69.8982 };
const startKey = "winkel-route-start";
const countryCenter = { lat: 18.8, lng: -70 };
const isStart = (value: unknown): value is Start => typeof value === "object" && value !== null
  && typeof (value as Start).name === "string" && Number.isFinite((value as Start).lat) && Number.isFinite((value as Start).lng);

/** Elegir lo que se entrega, pedir la ubicación a todos de una vez y ordenar las paradas. */
export default function AdminDayRoute() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const canUse = isAdmin || staff.role === "delivery";
  const [drivers, setDrivers] = useState<{ id: string; full_name: string }[]>([]);
  const [driver, setDriver] = useState("");
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [amount, setAmount] = useState("");
  const [day, setDay] = useState<"hoy" | "mañana">("mañana");
  const [asking, setAsking] = useState(false);
  const [placing, setPlacing] = useState<Delivery | null>(null);
  const [placeText, setPlaceText] = useState("");
  const [start, setStart] = useState<Start | null>(null);
  const [search, setSearch] = useState("");
  const [found, setFound] = useState<Start[] | null>(null);
  const [organized, setOrganized] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(startKey) ?? "null");
      // "Donde estoy" solo sirve el mismo día: mañana saldrá de otro lugar.
      if (isStart(saved) && (saved.name !== "Donde estoy" || saved.day === new Date().toDateString())) setStart(saved);
    } catch { /* guardado dañado: se elige otra vez */ }
  }, []);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name").eq("role", "delivery").order("full_name").then(({ data, error }) => {
      if (error) {
        console.error("No se pudieron cargar los delivery.", error);
        setErrorMessage("No se pudieron cargar los delivery. Recarga la página.");
      }
      setDrivers(data ?? []);
      if (data?.length === 1) setDriver(data[0].id);
    });
  }, [isAdmin, supabase]);

  const load = useCallback(async () => {
    if (!supabase || (isAdmin && !driver)) return;
    const { data, error } = await supabase.rpc("my_deliveries", { p_driver: driver || null });
    if (error) {
      reportBackground("No se pudieron cargar las entregas.", error);
      setErrorMessage(loadFailed);
    } else {
      setDeliveries(data as Delivery[]);
      setErrorMessage((current) => current === loadFailed ? "" : current);
    }
  }, [driver, isAdmin, supabase]);

  // Las ubicaciones van llegando mientras la pantalla está abierta.
  useEffect(() => {
    if (!canUse) return;
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [canUse, load]);

  const groups = useMemo(() => {
    const routes = new Map<string, Delivery[]>();
    for (const delivery of [...deliveries ?? []].sort((first, second) => first.route.localeCompare(second.route, "es", { numeric: true }) || first.number - second.number)) {
      routes.set(delivery.route, [...routes.get(delivery.route) ?? [], delivery]);
    }
    return [...routes];
  }, [deliveries]);

  if (!canUse) return <p>Esta pantalla es para los delivery y administración.</p>;

  const listed = groups.flatMap(([, group]) => group);
  const chosen = listed.filter((delivery) => selected.has(delivery.id));
  const toAsk = chosen.filter((delivery) => delivery.latitude === null && delivery.phone);
  const stops = (deliveries ?? []).filter((delivery) => delivery.position !== null);
  const places = stops.map(placeOf);
  const located = chosen.filter((delivery) => delivery.latitude !== null).length;
  // Cambia cuando llega o se corrige una ubicación de la ruta ya organizada.
  const placesKey = (list: Delivery[]) => list.map((delivery) => `${delivery.id}${delivery.latitude}${delivery.longitude}`).sort().join();
  const outdated = organized !== "" && organized !== placesKey((deliveries ?? []).filter((delivery) => organized.includes(delivery.id)));

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => on ? next.add(id) : next.delete(id));
      return next;
    });
  }

  function chooseStart(next: Start) {
    if (!inCountry(next)) return setErrorMessage("Ese punto está fuera de República Dominicana.");
    setErrorMessage("");
    setStart(next);
    setFound(null);
    window.localStorage.setItem(startKey, JSON.stringify(next));
  }

  function startFromHere(then?: (from: Start) => void) {
    setErrorMessage("");
    if (!navigator.geolocation) return setErrorMessage("Este navegador no puede leer tu ubicación. Toca el mapa.");
    navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        const here = { name: "Donde estoy", lat: coords.latitude, lng: coords.longitude, day: new Date().toDateString() };
        chooseStart(here);
        if (inCountry(here)) then?.(here);
      },
      () => setErrorMessage("No se pudo leer tu ubicación. Dale permiso al navegador o toca el mapa."),
      { enableHighAccuracy: true, timeout: 15_000 },
    );
  }

  async function findStart(event: FormEvent) {
    event.preventDefault();
    const text = search.trim();
    if (!text) return;
    const pasted = parsePoint(text);
    if (pasted) return chooseStart({ name: "Punto elegido", ...pasted });
    if (/palacio (presidencial|nacional)/i.test(text)) return setFound([palace]);
    setBusy(true);
    setErrorMessage("");
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: text, format: "jsonv2", countrycodes: "do", limit: "5", "accept-language": "es" })}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const results = await response.json() as { display_name: string; lat: string; lon: string }[];
      setFound(results.map((result) => ({ name: result.display_name, lat: Number(result.lat), lng: Number(result.lon) })));
    } catch (error) {
      console.error("No se pudo buscar el punto de partida.", error);
      setErrorMessage("No se pudo buscar ese lugar. Toca el mapa para marcarlo.");
    } finally {
      setBusy(false);
    }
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
      setNotice(result.sent === 1 ? "Se está enviando 1 mensaje. La ubicación aparecerá aquí sola." : `${result.sent} mensajes en fila: salen de uno en uno, 5 cada 5 minutos, para que WhatsApp no bloquee el número. Las ubicaciones aparecerán aquí solas.`);
      await load();
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudieron enviar los mensajes.");
    } finally {
      setAsking(false);
      setBusy(false);
    }
  }

  // El WhatsApp de una sola persona, por si WhaTicket no está conectado o no le llegó.
  async function markAsked(delivery: Delivery) {
    if (!supabase) return;
    const { error } = await supabase.rpc("mark_location_requested", { p_orders: [delivery.id], p_driver: driver || null });
    if (error) console.error("No se pudo anotar la solicitud.", error);
    else await load();
  }

  async function savePlace(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !placing) return;
    const point = parsePoint(placeText);
    if (!point || !inCountry(point)) return setErrorMessage("No veo una ubicación ahí. Toca el mapa, o pega los números, por ejemplo: 18.6963, -68.4340");
    setBusy(true);
    const { error } = await supabase.rpc("set_order_location", { p_order: placing.id, p_latitude: point.lat, p_longitude: point.lng });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la ubicación.", error);
      return setErrorMessage("No se pudo guardar la ubicación. Actualiza e inténtalo otra vez.");
    }
    setErrorMessage("");
    setPlacing(null);
    await load();
  }

  async function organize(from = start) {
    if (!supabase || !from || chosen.length === 0) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const mapped = chosen.flatMap((delivery) => { const place = placeOf(delivery); return place ? [{ delivery, place }] : []; });
    const order = [
      ...orderStops(from, mapped.map(({ place }) => place)).map((index) => mapped[index].delivery),
      // Sin provincia no hay cómo ubicarlos: van al final.
      ...chosen.filter((delivery) => !placeOf(delivery)),
    ];
    const { error } = await supabase.rpc("save_route", { p_orders: order.map((delivery) => delivery.id), p_driver: driver || null });
    if (error) {
      console.error("No se pudo guardar la ruta.", error);
      setErrorMessage("No se pudo guardar la ruta. Inténtalo otra vez.");
    } else {
      setOrganized(placesKey(chosen));
      await load();
      window.setTimeout(() => document.getElementById("route-stops")?.scrollIntoView({ behavior: "smooth" }), 100);
    }
    setBusy(false);
  }

  const legs = places.map((place, index) => {
    const from = index === 0 ? start : places[index - 1];
    return place && from ? roadKm(from, place) : 0;
  });

  return (
    <>
      <div className="staff-heading"><h1>Ruta del día</h1><button className="staff-button is-light" type="button" onClick={() => void load()}>Actualizar</button></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !placing && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {isAdmin && (
        <section className="staff-card">
          <label className="staff-field">Delivery<select value={driver} onChange={(event) => { setDeliveries(null); setSelected(new Set()); setOrganized(""); setNotice(""); setErrorMessage(""); setDriver(event.target.value); }}><option value="" disabled>Elige el delivery</option>{drivers.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label>
        </section>
      )}
      {!deliveries && !errorMessage && (!isAdmin || driver) && <p>Cargando…</p>}
      {deliveries?.length === 0 && <p className="staff-card">No hay pedidos asignados por entregar.</p>}
      {listed.length > 0 && (
        <>
          <section className="staff-card">
            <h2>1. Elige lo que vas a entregar</h2>
            <div className="route-choose">
              <button className="staff-button is-light" type="button" onClick={() => setSelected(new Set(listed.map((delivery) => delivery.id)))}>Elegir todos</button>
              <button className="staff-button is-light" type="button" disabled={selected.size === 0} onClick={() => setSelected(new Set())}>Quitar todos</button>
              <label>Elegir los primeros<input type="number" inputMode="numeric" min={1} max={listed.length} value={amount} onChange={(event) => { setAmount(event.target.value); setSelected(new Set(listed.slice(0, Math.max(0, Number(event.target.value))).map((delivery) => delivery.id))); }} /></label>
            </div>
            {groups.map(([route, group]) => (
              <div className="order-route" key={route}>
                <header><input type="checkbox" aria-label={`Elegir toda la ruta ${route}`} checked={group.every((delivery) => selected.has(delivery.id))} onChange={(event) => toggle(group.map((delivery) => delivery.id), event.target.checked)} /><h2>{route}</h2><span>{group.length} {group.length === 1 ? "pedido" : "pedidos"}</span></header>
                <ul>
                  {group.map((delivery) => (
                    <li className="route-order" key={delivery.id}>
                      <label><input type="checkbox" checked={selected.has(delivery.id)} onChange={(event) => toggle([delivery.id], event.target.checked)} /><span><strong>N.º {delivery.number} · {delivery.customer}</strong><small>{delivery.address}</small>{delivery.status !== "packed" && <small className="order-due">Todavía se está preparando</small>}{delivery.attempt && <small className="order-due">Reportado como no entregado</small>}</span></label>
                      <span className="route-place">
                        {delivery.latitude !== null ? <span className="staff-pill is-done">✓ Ubicación recibida</span>
                          : delivery.requested_at ? <span className="staff-pill">Pedida el {shortDate(delivery.requested_at)}</span>
                            : <span className="staff-pill is-route">Sin ubicación</span>}
                        <span>
                          {delivery.latitude === null && delivery.phone && <a href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(locationText(delivery.customer.split(" ")[0], delivery.number, day, delivery.token))}`} target="_blank" rel="noreferrer" onClick={() => void markAsked(delivery)}>WhatsApp</a>}
                          <button type="button" onClick={() => { setErrorMessage(""); setPlaceText(""); setPlacing(delivery); }}>{delivery.latitude === null ? "Ponerla" : "Cambiarla"}</button>
                        </span>
                      </span>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </section>

          <section className="staff-card">
            <h2>2. Pide la ubicación</h2>
            <p>{chosen.length === 0 ? "Elige primero los pedidos." : `${located} de ${chosen.length} ya tienen ubicación.`}</p>
            <div className="route-choose">
              <label>¿Cuándo entregas?<select value={day} onChange={(event) => setDay(event.target.value as typeof day)}><option value="hoy">Hoy</option><option value="mañana">Mañana</option></select></label>
              <button className="staff-button" type="button" disabled={busy || toAsk.length === 0} onClick={() => setAsking(true)}>Pedir ubicación por WhatsApp ({toAsk.length})</button>
            </div>
          </section>

          <section className="staff-card">
            <h2>3. ¿Desde dónde sales?</h2>
            <form className="route-choose" onSubmit={(event) => void findStart(event)}>
              <label className="is-wide">Busca el lugar<input type="search" placeholder="Por ejemplo: Palacio Nacional" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
              <button className="staff-button" type="submit" disabled={busy || !search.trim()}>Buscar</button>
              <button className="staff-button is-light" type="button" onClick={() => startFromHere()}>Salgo de donde estoy</button>
            </form>
            {found && (found.length === 0 ? <p>No encontré ese lugar. Escríbelo de otra forma o toca el mapa.</p> : <ul className="route-found">{found.map((place) => <li key={`${place.lat}${place.lng}`}><button type="button" onClick={() => chooseStart(place)}>{place.name}</button></li>)}</ul>)}
            <p role="status">{start ? <>Sales de: <strong>{start.name}</strong></> : "También puedes tocar el mapa para marcarlo."}</p>
            <LocationMap pins={start ? [{ ...start, label: "S", title: start.name, kind: "start" }] : []} center={start ?? countryCenter} zoom={start ? 13 : 8} onPick={(point) => chooseStart({ name: "Punto elegido en el mapa", ...point })} />
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy || (isAdmin && !start) || chosen.length === 0} onClick={() => start ? void organize() : startFromHere((here) => void organize(here))}>{busy ? "Un momento…" : start || isAdmin ? `Organizar ruta (${chosen.length})` : `Salir de donde estoy y organizar (${chosen.length})`}</button></div>
          </section>
        </>
      )}

      {stops.length > 0 && (
        <section className="staff-card" id="route-stops">
          <h2>4. Entrega en este orden</h2>
          {outdated && <p className="voucher-warning" role="status">Llegaron ubicaciones nuevas. <button className="link-button" type="button" disabled={busy || !start} onClick={() => void organize()}>Organizar otra vez</button></p>}
          <p>{stops.length} {stops.length === 1 ? "parada" : "paradas"}{start && ` · unos ${Math.round(legs.reduce((total, km) => total + km, 0))} km`}{places.some((place) => !place?.exact) && " · Las paradas amarillas usan el municipio, porque el cliente no ha mandado su ubicación."}</p>
          <LocationMap line center={start ?? countryCenter} pins={[
            ...(start ? [{ ...start, label: "S", title: `Salida: ${start.name}`, kind: "start" as const }] : []),
            ...stops.flatMap((delivery, index) => { const place = places[index]; return place ? [{ lat: place.lat, lng: place.lng, label: String(index + 1), title: `${index + 1}. ${delivery.customer}`, ...(place.exact ? {} : { kind: "approximate" as const }) }] : []; }),
          ]} />
          {start && <div className="staff-form-buttons">{routeLinks(start, stops).map((link, index) => <a className="staff-button" key={link} href={link} target="_blank" rel="noreferrer">{stops.length <= stopsPerLink ? "Abrir en Google Maps" : `Google Maps: paradas ${index * stopsPerLink + 1} a ${Math.min(stops.length, (index + 1) * stopsPerLink)}`}</a>)}</div>}
          <ol className="route-stops">
            {stops.map((delivery, index) => (
              <li key={delivery.id}>
                <b className={`stop-number${places[index]?.exact ? "" : " is-approximate"}`}>{index + 1}</b>
                <span><strong>{delivery.customer} · N.º {delivery.number}</strong><small>{delivery.address}</small><small>{dueOf(delivery) === 0 ? "Ya está pagado" : `Cobrar ${money(dueOf(delivery))}`}{legs[index] >= 1 && ` · a unos ${Math.round(legs[index])} km de la anterior`}{!places[index]?.exact && " · ubicación aproximada"}</small></span>
                <span className="staff-form-buttons"><a className="staff-button is-light" href={mapsLink(delivery)} target="_blank" rel="noreferrer">Llevarme</a>{delivery.phone && <a className="staff-button is-light" href={`tel:+1${delivery.phone}`} aria-label={`Llamar a ${delivery.customer}: ${formatPhone(delivery.phone)}`}>Llamar</a>}</span>
              </li>
            ))}
          </ol>
          {!isAdmin && <Link className="staff-button" href="/admin/entregas">Ir a entregar y cobrar</Link>}
        </section>
      )}

      {asking && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="ask-title">
            <h2 id="ask-title">Pedir la ubicación a {toAsk.length} {toAsk.length === 1 ? "cliente" : "clientes"}</h2>
            <p>Les llegará por WhatsApp:</p>
            <p className="voucher-good">{toAsk[0] && locationText(toAsk[0].customer.split(" ")[0], toAsk[0].number, day, "…")}</p>
            {toAsk.some((delivery) => delivery.requested_at) && <p className="voucher-warning">A {toAsk.filter((delivery) => delivery.requested_at).length} ya se les había pedido: recibirán el mensaje otra vez.</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void ask()}>{busy ? "Enviando…" : "Sí, enviar"}</button><button className="staff-button is-light" type="button" disabled={busy} autoFocus onClick={() => setAsking(false)}>Volver</button></div>
          </div>
        </div>
      )}

      {placing && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="place-title" onSubmit={(event) => void savePlace(event)}>
            <h2 id="place-title">Ubicación de {placing.customer}</h2>
            <p>{placing.address}</p>
            <LocationMap pins={parsePoint(placeText) ? [{ ...parsePoint(placeText)!, label: "●" }] : []} center={placeOf(placing) ?? countryCenter} zoom={placeOf(placing) ? 13 : 8} onPick={(point) => setPlaceText(`${point.lat.toFixed(6)}, ${point.lng.toFixed(6)}`)} />
            <label className="staff-field">Toca el mapa, o pega los números de la ubicación<input required autoComplete="off" placeholder="18.6963, -68.4340" value={placeText} onChange={(event) => setPlaceText(event.target.value)} /></label>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Guardar ubicación</button><button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setPlacing(null); }}>Volver</button></div>
          </form>
        </div>
      )}
    </>
  );
}
