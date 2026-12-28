"use client";

import { useEffect, useRef, useState } from "react";
import { inCountry, type Point } from "@/lib/deliveries";

type Place = Point & { name: string; area: string };
type Found = { geometry: { coordinates: [number, number] }; properties: Record<string, string | undefined> };

/** Quita lo que los mapas no conocen: "#12", "casa 5", "apto 3B". */
const clean = (text: string) => text.replace(/\bc\//gi, "calle ").replace(/#\s*\w+|\b(casa|apto|apt|apartamento)\.?\s*(no\.?|n[.º°]*|#)?\s*\d+\w*/gi, " ").replace(/[\s,]+/g, " ").trim();

/** La misma calle llega de los dos buscadores: se deja una por cada 300 metros. */
const same = (a: Place, b: Place) => a.name === b.name && (a.area === b.area || Math.hypot(a.lat - b.lat, a.lng - b.lng) < .003);
const unique = (places: Place[]) => places.filter((place, index) => inCountry(place) && places.findIndex((other) => same(other, place)) === index).slice(0, 6);

/** Photon (OpenStreetMap) está hecho para sugerir mientras se escribe. Solo recibe el texto buscado, nunca el nombre ni el pedido. */
async function suggest(text: string, near: Point | null, signal: AbortSignal): Promise<Place[]> {
  const query = new URLSearchParams({ q: text, limit: "10", bbox: "-72.05,17.4,-68.2,20" });
  if (near) { query.set("lat", String(near.lat)); query.set("lon", String(near.lng)); }
  const response = await fetch(`https://photon.komoot.io/api/?${query}`, { signal });
  if (!response.ok) throw new Error(`Photon ${response.status}`);
  const { features } = await response.json() as { features: Found[] };
  return features.filter(({ properties }) => properties.countrycode === "DO").map(({ geometry: { coordinates: [lng, lat] }, properties: p }) => {
    const name = p.name ?? [p.street, p.housenumber].filter(Boolean).join(" ");
    return { lat, lng, name, area: [...new Set([p.name && p.street, p.locality, p.district, p.city, p.state])].filter((part) => part && part !== name).join(", ") };
  }).filter(({ name }) => name);
}

/** Nominatim conoce más calles, pero no permite buscar en cada letra: solo se usa al tocar "Buscar". */
async function look(text: string, signal: AbortSignal): Promise<Place[]> {
  const response = await fetch(`https://nominatim.openstreetmap.org/search?${new URLSearchParams({ q: text, format: "jsonv2", countrycodes: "do", limit: "6", "accept-language": "es" })}`, { signal });
  if (!response.ok) throw new Error(`Nominatim ${response.status}`);
  return (await response.json() as { lat: string; lon: string; display_name: string }[]).map(({ lat, lon, display_name }) => {
    const [name, ...rest] = display_name.split(", ");
    return { lat: Number(lat), lng: Number(lon), name, area: rest.filter((part) => !/^\d+$/.test(part) && part !== "República Dominicana").join(", ") };
  });
}

/** Buscador de direcciones escritas: al elegir una, el pin cae ahí. */
export default function AddressSearch({ near, onPick, t }: { near: Point | null; onPick: (point: Point) => void; t: (text: string) => string }) {
  const [text, setText] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const [state, setState] = useState<"" | "searching" | "failed">("");
  const input = useRef<HTMLInputElement>(null);
  const running = useRef<AbortController | null>(null);
  const timer = useRef(0);

  useEffect(() => () => { window.clearTimeout(timer.current); running.current?.abort(); }, []);

  function stop() {
    window.clearTimeout(timer.current);
    running.current?.abort();
    setState("");
  }

  async function search(value: string, full: boolean) {
    stop();
    const wanted = clean(value);
    if (wanted.length < 3) return setPlaces(null);
    const control = running.current = new AbortController();
    setState("searching");
    const results = await Promise.allSettled(full ? [look(wanted, control.signal), suggest(wanted, near, control.signal)] : [suggest(wanted, near, control.signal)]);
    if (control.signal.aborted) return;
    const good = results.filter((result) => result.status === "fulfilled");
    setState(good.length ? "" : "failed");
    setPlaces(good.length ? unique(good.flatMap(({ value: found }) => found)) : null);
  }

  function change(value: string) {
    stop();
    setText(value);
    if (clean(value).length < 3) return setPlaces(null);
    timer.current = window.setTimeout(() => void search(value, false), 450);
  }

  function choose(place: Place) {
    stop();
    setText([place.name, place.area].filter(Boolean).join(", "));
    setPlaces(null);
    input.current?.blur();
    onPick({ lat: place.lat, lng: place.lng });
  }

  return (
    <form className="spot-search" role="search" onSubmit={(event) => { event.preventDefault(); void search(text, true); }}>
      <div>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6.5" /><path d="m15.5 15.5 5 5" /></svg>
        <input ref={input} type="text" enterKeyHint="search" autoComplete="off" maxLength={150} value={text} placeholder={t("Escribe la calle y el sector")} aria-label={t("Buscar dirección")} onChange={(event) => change(event.target.value)} />
        {text && <button className="is-clear" type="button" aria-label={t("Borrar")} onClick={() => { change(""); input.current?.focus(); }}>×</button>}
        <button type="submit" disabled={clean(text).length < 3}>{t("Buscar")}</button>
      </div>
      {places && places.length > 0 && <ul>{places.map((place, index) => <li key={index}><button type="button" onClick={() => choose(place)}><b>{place.name}</b><small>{place.area}</small></button></li>)}</ul>}
      <p role="status">{state === "searching" ? t("Buscando…") : state === "failed" ? t("No se pudo buscar. Inténtalo otra vez o pon el pin en el mapa.") : places?.length === 0 ? t("No la encontramos. Prueba solo con la calle y el sector, o pon el pin en el mapa.") : ""}</p>
    </form>
  );
}
