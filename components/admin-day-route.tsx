"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { OnWayStrip } from "@/components/on-way";
import RoutesToValidate from "@/components/routes-to-validate";
import DangerNote from "@/components/danger-note";
import LocationMap from "@/components/location-map";
import RouteWatch from "@/components/route-watch";
import WriteCustomer from "@/components/write-customer";
import { reportBackground } from "@/lib/background-error";
import { cleanDay, hereName, inCountry, locationText, maxLocationAsk, longestDay, mapsLink, orderStops, outsideRoute, palace, parsePoint, placeOf, roadKm, routeLinks, savedStart, startKey, stopsPerLink, tripOrder, type Delivery, type Start } from "@/lib/deliveries";
import { dueOf, money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const loadFailed = "No se pudieron cargar las entregas. Recarga la página.";
/** Los que quedan fuera de ruta y ya se decidió quitar o llevar hoy. */
const outsideKey = "winkel-route-outside";
type Decided = { day: string; removed: string[]; kept: string[] };
function readDecided(): Decided {
  const none = { day: storeDate(), removed: [], kept: [] };
  try {
    const saved = JSON.parse(window.localStorage.getItem(outsideKey) ?? "null") as Decided | null;
    return saved?.day === none.day && Array.isArray(saved.removed) && Array.isArray(saved.kept) ? saved : none;
  } catch { return none; }
}
const directionKey = "winkel-route-direction";
/** «2026-01-02» se lee «el viernes 2 de enero». */
const spokenDay = (date: string) => date ? `el ${new Intl.DateTimeFormat("es-DO", { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T12:00:00Z`)).replace(",", "")}` : "";
const storeDate = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());
type When = "hoy" | "mañana" | "fecha" | "texto";
const countryCenter = { lat: 18.8, lng: -70 };

/** Elegir lo que se entrega, pedir la ubicación a todos de una vez y ordenar las paradas. */
export default function AdminDayRoute() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const canUse = isAdmin || staff.role === "delivery";
  const [drivers, setDrivers] = useState<{ id: string; full_name: string }[]>([]);
  const [driver, setDriver] = useState("");
  const [deliveries, setDeliveries] = useState<Delivery[] | null>(null);
  /** Van todos en la ruta: aquí están solo los que se quitaron. */
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [kept, setKept] = useState<Set<string>>(new Set());
  const [farFirst, setFarFirst] = useState(true);
  const [when, setWhen] = useState<When>("mañana");
  const [date, setDate] = useState("");
  const [dayText, setDayText] = useState("");
  const day = when === "fecha" ? spokenDay(date) : when === "texto" ? cleanDay(dayText) : when;
  const [locating, setLocating] = useState(false);
  const [startError, setStartError] = useState("");
  const [asking, setAsking] = useState(false);
  /** A quiénes se les va a pedir la ubicación ahora: máximo 5 cada vez. */
  const [picked, setPicked] = useState<Set<string>>(new Set());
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
    setFarFirst(window.localStorage.getItem(directionKey) !== "near");
    setStart(savedStart());
    const decided = readDecided();
    setSkipped(new Set(decided.removed));
    setKept(new Set(decided.kept));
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
      // El delivery solo organiza lo que ya validó y firmó.
      setDeliveries((data as Delivery[]).filter((delivery) => isAdmin || delivery.dispatched !== false));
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

  const outside = useMemo(() => outsideRoute(start ?? palace, (deliveries ?? []).filter((delivery) => !skipped.has(delivery.id))), [deliveries, skipped, start]);

  if (!canUse) return <p>Esta pantalla es para los delivery y administración.</p>;

  const listed = groups.flatMap(([, group]) => group);
  // Lo reportado como no entregado vuelve a la tienda: no entra en la ruta.
  const chosen = listed.filter((delivery) => !skipped.has(delivery.id) && !delivery.attempt);
  const outsideIds = new Map((outside?.stops ?? []).map((stop) => [stop.delivery.id, stop]));
  /** Lo que Winky todavía no ha preguntado. */
  const toWarn = outside && { ...outside, stops: outside.stops.filter(({ delivery }) => !kept.has(delivery.id)) };
  // Quien no ha mandado su ubicación sigue en la lista hasta que llegue: primero a quien todavía no se le ha pedido.
  const missing = chosen.filter((delivery) => delivery.latitude === null).sort((a, b) => (a.requested_at ?? "").localeCompare(b.requested_at ?? ""));
  const received = chosen.filter((delivery) => delivery.latitude !== null);
  const toAsk = missing.filter((delivery) => delivery.phone && picked.has(delivery.id)).slice(0, maxLocationAsk);
  const stops = tripOrder((deliveries ?? []).filter((delivery) => delivery.position !== null && !delivery.attempt));
  const places = stops.map(placeOf);
  // Cambia cuando llega o se corrige una ubicación de la ruta ya organizada.
  const placesKey = (list: Delivery[]) => list.map((delivery) => `${delivery.id}${delivery.latitude}${delivery.longitude}`).sort().join();
  const outdated = organized !== "" && organized !== placesKey((deliveries ?? []).filter((delivery) => organized.includes(delivery.id)));

  function toggle(ids: string[], on: boolean) {
    setSkipped((current) => {
      const next = new Set(current);
      ids.forEach((id) => on ? next.delete(id) : next.add(id));
      return next;
    });
  }

  function decide(ids: string[], remove: boolean) {
    const saved = readDecided();
    const others = (list: string[]) => list.filter((id) => !ids.includes(id));
    window.localStorage.setItem(outsideKey, JSON.stringify({ day: saved.day, removed: remove ? [...others(saved.removed), ...ids] : others(saved.removed), kept: remove ? others(saved.kept) : [...others(saved.kept), ...ids] } satisfies Decided));
    if (!remove) return setKept((current) => new Set([...current, ...ids]));
    toggle(ids, false);
    // Si ya estaba en la ruta ordenada, se saca de una vez.
    const rest = stops.filter((delivery) => !ids.includes(delivery.id));
    if (start && rest.length > 0 && rest.length < stops.length) void organize(start, farFirst, rest);
  }

  function chooseStart(next: Start) {
    if (!inCountry(next)) return setStartError("Ese punto está fuera de República Dominicana.");
    setStartError("");
    setStart(next);
    setFound(null);
    window.localStorage.setItem(startKey, JSON.stringify(next));
  }

  function startFromHere(then?: (from: Start) => void) {
    setStartError("");
    if (!navigator.geolocation) return setStartError("Este navegador no puede leer tu ubicación. Toca el mapa.");
    setLocating(true);
    const read = (precise: boolean) => navigator.geolocation.getCurrentPosition(
      ({ coords }) => {
        setLocating(false);
        const here = { name: hereName, lat: coords.latitude, lng: coords.longitude, day: new Date().toDateString() };
        chooseStart(here);
        if (inCountry(here)) then?.(here);
      },
      (error) => {
        // Bajo techo el GPS puede no contestar: la ubicación por la red sirve igual para ordenar la ruta.
        if (precise && error.code !== error.PERMISSION_DENIED) return read(false);
        setLocating(false);
        setStartError(error.code === error.PERMISSION_DENIED
          ? "El teléfono no le dio permiso a la página. En iPhone: Ajustes > Privacidad y seguridad > Localización, actívala y en tu navegador elige «Al usar la app». Luego vuelve y toca el botón otra vez."
          : "No se pudo leer tu ubicación. Activa el GPS e inténtalo otra vez, o toca el mapa.");
      },
      { enableHighAccuracy: precise, timeout: precise ? 10_000 : 15_000, maximumAge: 60_000 },
    );
    read(true);
  }

  async function findStart(event: FormEvent) {
    event.preventDefault();
    const text = search.trim();
    if (!text) return;
    const pasted = parsePoint(text);
    if (pasted) return chooseStart({ name: "Punto elegido", ...pasted });
    if (/palacio (presidencial|nacional)/i.test(text)) return setFound([palace]);
    setBusy(true);
    setStartError("");
    try {
      const response = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: text, format: "jsonv2", countrycodes: "do", limit: "5", "accept-language": "es" })}`);
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const results = await response.json() as { display_name: string; lat: string; lon: string }[];
      setFound(results.map((result) => ({ name: result.display_name, lat: Number(result.lat), lng: Number(result.lon) })));
    } catch (error) {
      console.error("No se pudo buscar el punto de partida.", error);
      setStartError("No se pudo buscar ese lugar. Toca el mapa para marcarlo.");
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
      setPicked(new Set());
      setNotice(result.sent === 1 ? "Se está enviando 1 mensaje. La ubicación aparecerá aquí sola." : `${result.sent} mensajes en fila: salen de uno en uno. Las ubicaciones aparecerán aquí solas. Ya puedes elegir otros ${maxLocationAsk}.`);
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

  async function organize(from = start, far = farFirst, list = chosen) {
    if (!supabase || !from || list.length === 0) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    // Si solo quedan las del retorno, ya le toca a cada una: se ordenan como las demás.
    const returning = list.every((delivery) => delivery.deferred_at);
    if (returning) await Promise.all(list.map((delivery) => supabase.rpc("defer_delivery", { p_order: delivery.id, p_later: false })));
    const later = returning ? [] : list.filter((delivery) => delivery.deferred_at);
    const mapped = list.filter((delivery) => !later.includes(delivery)).flatMap((delivery) => { const place = placeOf(delivery); return place ? [{ delivery, place }] : []; });
    const order = [
      ...orderStops(from, mapped.map(({ place }) => place), far).map((index) => mapped[index].delivery),
      // Sin provincia no hay cómo ubicarlos: van al final.
      ...list.filter((delivery) => !placeOf(delivery) && !later.includes(delivery)),
      ...later,
    ];
    const { error } = await supabase.rpc("save_route", { p_orders: order.map((delivery) => delivery.id), p_driver: driver || null });
    if (error) {
      console.error("No se pudo guardar la ruta.", error);
      setErrorMessage("No se pudo guardar la ruta. Inténtalo otra vez.");
    } else {
      setOrganized(placesKey(list));
      await load();
      window.setTimeout(() => document.getElementById("route-stops")?.scrollIntoView({ behavior: "smooth" }), 100);
    }
    setBusy(false);
  }

  async function defer(delivery: Delivery, later: boolean) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("defer_delivery", { p_order: delivery.id, p_later: later });
    if (error) {
      console.error("No se pudo cambiar el turno de la entrega.", error);
      setErrorMessage("No se pudo cambiar el turno. Pulsa Actualizar e inténtalo otra vez.");
    } else {
      setNotice(later ? `${delivery.customer} queda para el retorno: pasó al final de tu ruta.` : `${delivery.customer} volvió a su turno.`);
      await load();
    }
    setBusy(false);
  }

  function chooseDirection(far: boolean) {
    setFarFirst(far);
    window.localStorage.setItem(directionKey, far ? "far" : "near");
    // Si la ruta ya está hecha, se voltea de una vez.
    if (stops.length > 0) void organize(start, far, stops);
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
          <label className="staff-field">Delivery<select value={driver} onChange={(event) => { setDeliveries(null); setSkipped(new Set(readDecided().removed)); setOrganized(""); setNotice(""); setErrorMessage(""); setDriver(event.target.value); }}><option value="" disabled>Elige el delivery</option>{drivers.map((item) => <option key={item.id} value={item.id}>{item.full_name}</option>)}</select></label>
        </section>
      )}
      {!isAdmin && <OnWayStrip deliveries={deliveries} driver={staff.name} onChange={load} />}
      {!isAdmin && <RoutesToValidate staffId={staff.id} refresh={deliveries} />}
      {!deliveries && !errorMessage && (!isAdmin || driver) && <p>Cargando…</p>}
      {deliveries?.length === 0 && <p className="staff-card">{isAdmin ? "No hay pedidos asignados por entregar." : "No tienes pedidos firmados por entregar."}</p>}
      {toWarn && toWarn.stops.length > 0 && !asking && !placing && <RouteWatch found={toWarn} busy={busy} onRemove={() => decide(toWarn.stops.map(({ delivery }) => delivery.id), true)} onKeep={() => decide(toWarn.stops.map(({ delivery }) => delivery.id), false)} />}
      {outside && <DangerNote>
        <strong>{outside.stops.length === 1 ? "1 cliente está fuera de ruta" : `${outside.stops.length} clientes están fuera de ruta`}</strong>
        <span>La ruta es para {outside.main}.</span>
        <ul>{outside.stops.map(({ delivery, place, km }) => <li key={delivery.id}><span>N.º {delivery.number} · {delivery.customer}, en {place}: unos {km} km más</span><button type="button" disabled={busy} onClick={() => decide([delivery.id], true)}>Quitar</button></li>)}</ul>
      </DangerNote>}
      {listed.length > 0 && (
        <>
          <section className="staff-card">
            <h2>1. Tus entregas</h2>
            <p role="status"><strong>{chosen.length === listed.length ? listed.length === 1 ? "Va 1 entrega" : `Van las ${listed.length} entregas` : `Van ${chosen.length} de ${listed.length} entregas`}.</strong> El orden lo pongo yo. Quita solo las que no lleves.</p>
            {listed.length > 1 && <div className="route-choose">
              <button className="staff-button is-light" type="button" disabled={skipped.size === 0} onClick={() => setSkipped(new Set())}>Llevar todas</button>
              <button className="staff-button is-light" type="button" disabled={chosen.length === 0} onClick={() => setSkipped(new Set(listed.map((delivery) => delivery.id)))}>Quitar todas</button>
            </div>}
            {groups.map(([route, group]) => (
              <div className="order-route" key={route}>
                <header><input type="checkbox" aria-label={`Llevar toda la ruta ${route}`} checked={group.every((delivery) => !skipped.has(delivery.id))} onChange={(event) => toggle(group.map((delivery) => delivery.id), event.target.checked)} /><h2>{route}</h2><span>{group.length} {group.length === 1 ? "pedido" : "pedidos"}</span></header>
                <ul>
                  {group.map((delivery) => (
                    <li className="route-order" key={delivery.id}>
                      <label><input type="checkbox" checked={!skipped.has(delivery.id)} onChange={(event) => toggle([delivery.id], event.target.checked)} /><span><strong>N.º {delivery.number} · {delivery.customer}</strong><small>{delivery.address}</small>{delivery.status !== "packed" && <small className="order-due">Todavía se está preparando</small>}{outsideIds.has(delivery.id) && <small className="is-outside">⚠ Fuera de ruta</small>}{delivery.attempt && <small className="order-due">Reportado como no entregado</small>}</span></label>
                      <span className="route-place">
                        {delivery.latitude !== null ? <span className="staff-pill is-done">✓ Ubicación recibida</span>
                          : delivery.requested_at ? <span className="staff-pill">Pedida el {shortDate(delivery.requested_at)}</span>
                            : <span className="staff-pill is-route">Sin ubicación</span>}
                        <span>
                          {delivery.latitude === null && delivery.phone && <a href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(locationText(delivery.customer.split(" ")[0], delivery.number, day || "mañana", delivery.token))}`} target="_blank" rel="noreferrer" onClick={() => void markAsked(delivery)}>WhatsApp</a>}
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
            <p>{chosen.length === 0 ? "No llevas ninguna entrega." : `${received.length} de ${chosen.length} ya mandaron su ubicación.`}</p>
            <div className="route-choose">
              <label>¿Cuándo entregas?<select value={when} onChange={(event) => setWhen(event.target.value as When)}><option value="hoy">Hoy</option><option value="mañana">Mañana</option><option value="fecha">Elegir un día</option><option value="texto">Escribirlo yo</option></select></label>
              {when === "fecha" && <label>¿Qué día?<input type="date" min={storeDate()} value={date} onChange={(event) => setDate(event.target.value)} /></label>}
              {when === "texto" && <label className="is-wide">Escríbelo como lo leerá el cliente<input type="text" maxLength={longestDay} placeholder="Por ejemplo: el viernes en la tarde" value={dayText} onChange={(event) => setDayText(event.target.value)} /></label>}
            </div>
            {(when === "fecha" || when === "texto") && <p role="status">{day ? <>El cliente leerá: «Tu pedido sale para entrega <strong>{day}</strong>».</> : when === "fecha" ? "Elige el día." : "Escribe cuándo entregas, sin enlaces."}</p>}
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
                    </label></li>
                  );
                })}
              </ul>
              <button className="staff-button ask-send" type="button" disabled={busy || !day || toAsk.length === 0} onClick={() => setAsking(true)}>{toAsk.length === 0 ? "Elige los clientes" : `Pedir ubicación por WhatsApp (${toAsk.length} de ${maxLocationAsk})`}</button>
            </>}
            {received.length > 0 && <>
              <h3 className="ask-heading">Ya mandaron su ubicación ({received.length})</h3>
              <ul className="ask-list is-done">{received.map((delivery) => <li key={delivery.id}><span aria-hidden="true">✓</span><strong>{delivery.customer} · N.º {delivery.number}</strong></li>)}</ul>
            </>}
          </section>

          <section className="staff-card">
            <h2>3. ¿Por dónde empiezas?</h2>
            <div className="route-direction" role="radiogroup" aria-label="¿Por dónde empiezas?">
              {[{ far: true, name: "Por el más lejos", detail: "Vas entregando de regreso y terminas cerca de donde saliste." }, { far: false, name: "Por el más cerca", detail: "Vas entregando de camino y terminas en el más lejos." }].map(({ far, name, detail }) => (
                <label key={name}><input type="radio" name="direction" checked={farFirst === far} disabled={busy} onChange={() => chooseDirection(far)} /><span><strong>{name}</strong><small>{detail}</small></span></label>
              ))}
            </div>
          </section>

          <section className="staff-card">
            <h2>4. ¿Desde dónde sales?</h2>
            <button className="staff-button route-here" type="button" disabled={locating} onClick={() => startFromHere()}>{locating ? "Buscando tu ubicación…" : start?.name === hereName ? "📍 Actualizar mi ubicación actual" : "📍 Usar mi ubicación actual"}</button>
            {startError && <p className="staff-error" role="alert">{startError}</p>}
            {start?.name === hereName && !locating && !startError && <p className="voucher-good" role="status">✓ Listo: sales de donde estás ahora.</p>}
            <form className="route-choose" onSubmit={(event) => void findStart(event)}>
              <label className="is-wide">O busca otro lugar<input type="search" placeholder="Por ejemplo: Palacio Nacional" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
              <button className="staff-button" type="submit" disabled={busy || !search.trim()}>Buscar</button>
            </form>
            {found && (found.length === 0 ? <p>No encontré ese lugar. Escríbelo de otra forma o toca el mapa.</p> : <ul className="route-found">{found.map((place) => <li key={`${place.lat}${place.lng}`}><button type="button" onClick={() => chooseStart(place)}>{place.name}</button></li>)}</ul>)}
            <p role="status">{start ? start.name !== hereName && <>Sales de: <strong>{start.name}</strong></> : "También puedes tocar el mapa para marcarlo."}</p>
            <LocationMap pins={start ? [{ ...start, label: "S", title: start.name, kind: "start" }] : []} center={start ?? countryCenter} zoom={start ? 13 : 8} onPick={(point) => chooseStart({ name: "Punto elegido en el mapa", ...point })} />
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy || locating || chosen.length === 0} onClick={() => start ? void organize() : startFromHere((here) => void organize(here))}>{busy || locating ? "Un momento…" : start ? `Ordenar mi ruta (${chosen.length})` : `Salir de donde estoy y ordenar (${chosen.length})`}</button></div>
          </section>
        </>
      )}

      {stops.length > 0 && (
        <section className="staff-card" id="route-stops">
          <h2>5. Entrega en este orden</h2>
          {outdated && <p className="voucher-warning" role="status">Llegaron ubicaciones nuevas. <button className="link-button" type="button" disabled={busy || !start} onClick={() => void organize()}>Ordenar otra vez</button></p>}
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
                <span><strong>{delivery.customer} · N.º {delivery.number}</strong><small>{delivery.address}</small><small>{dueOf(delivery) === 0 ? "Ya está pagado" : `Cobrar ${money(dueOf(delivery))}`}{legs[index] >= 1 && ` · a unos ${Math.round(legs[index])} km de la anterior`}{!places[index]?.exact && " · ubicación aproximada"}</small>{delivery.deferred_at ? <span className="staff-pill">Entregar al retorno</span> : index === 0 && <span className="staff-pill is-done">Sigue esta</span>}</span>
                <span className="staff-form-buttons"><a className="staff-button is-light" href={mapsLink(delivery)} target="_blank" rel="noreferrer">Llevarme</a><WriteCustomer delivery={delivery} />{!isAdmin && <Link className="staff-button is-light" href={`/admin/entregas#${delivery.id}`}>Entregar o reportar</Link>}{delivery.status === "packed" && delivery.dispatched !== false && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void defer(delivery, !delivery.deferred_at)}>{delivery.deferred_at ? "Volver a su turno" : "Entregar al retorno"}</button>}</span>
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
