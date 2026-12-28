import type { ReturnRequest } from "@/lib/returns";
import { zonePlaces } from "@/lib/zone-places";

export type Point = { lat: number; lng: number };
export type Attempt = { reason: AttemptReason; detail: string | null; photo_path: string | null; created_at: string; returned_at?: string | null; returned_by_name?: string | null };
export const attemptReasons = {
  no_answer: "No contestó",
  not_home: "No había nadie",
  refused: "No quiso recibirlo",
  no_money: "No tenía el dinero",
  wrong_address: "La dirección está mal",
  another_day: "Pidió otro día",
  other: "Otro motivo",
} as const;
export type AttemptReason = keyof typeof attemptReasons;

/** Lo que devuelve "my_deliveries". */
export type Delivery = {
  id: string;
  number: number;
  status: "confirmed" | "collecting" | "preparing" | "packed";
  units: number;
  total: number;
  paid: number;
  packages: number | null;
  note: string | null;
  payment_method: "cash" | "transfer" | "mixed";
  transfer_amount: number;
  /** Comprobante enviado que administración todavía no ha revisado. */
  pending_transfer: number | null;
  rejected_reason: string | null;
  route: string;
  customer: string;
  phone: string | null;
  address: string;
  token: string;
  requested_at: string | null;
  /** Lugar en la ruta organizada. */
  position: number | null;
  /** No pudo recibir en su turno: se le entrega cuando el delivery vuelva a pasar. */
  deferred_at?: string | null;
  /** Salió hacia este cliente, y a qué hora llega más o menos. */
  on_way_at?: string | null;
  eta_at?: string | null;
  /** Ya validó sus paquetes y firmó que lo recibió. */
  dispatched?: boolean;
  latitude: number | null;
  longitude: number | null;
  province: string | null;
  municipality: string | null;
  /** La prueba de que no se pudo entregar, mientras administración no decide. */
  attempt: Attempt | null;
  attempts: number;
  fragile: boolean;
  /** Cambios que el cliente va a mandar de vuelta. */
  returns: ReturnRequest[];
  items: { variant_id: string; product_name: string; option_name: string; quantity: number; unit_price: number }[];
};

export const attemptText = (attempt: Attempt) => [attemptReasons[attempt.reason], attempt.detail].filter(Boolean).join(": ");

/**
 * El orden de las entregas que quedan: primero las que siguen, después las del retorno y al final las que vuelven a la tienda.
 * Al retornar se pasa primero por la última que se dejó.
 */
export function tripOrder(deliveries: Delivery[]) {
  const turn = (delivery: Delivery) => delivery.attempt ? 2 : delivery.deferred_at ? 1 : 0;
  return [...deliveries].sort((first, second) => turn(first) - turn(second) || (turn(first) === 1 ? second.deferred_at!.localeCompare(first.deferred_at!) : 0));
}

/** El punto que mandó el cliente o, si falta, el aproximado de su municipio. */
export function placeOf({ latitude, longitude, province, municipality }: Pick<Delivery, "latitude" | "longitude" | "province" | "municipality">): (Point & { exact: boolean }) | null {
  if (latitude !== null && longitude !== null) return { lat: latitude, lng: longitude, exact: true };
  const zones = province ? zonePlaces[province] : undefined;
  const zone = zones?.[municipality ?? ""] ?? zones?.[""];
  return zone ? { lat: zone[0], lng: zone[1], exact: false } : null;
}

const radians = Math.PI / 180;
/** Kilómetros por carretera, estimados: la línea recta más un 30% de curvas. */
export function roadKm(from: Point, to: Point) {
  const half = Math.sin((to.lat - from.lat) * radians / 2) ** 2
    + Math.cos(from.lat * radians) * Math.cos(to.lat * radians) * Math.sin((to.lng - from.lng) * radians / 2) ** 2;
  return 2 * 6371 * Math.asin(Math.sqrt(half)) * 1.3;
}

/**
 * El orden que menos kilómetros recorre entre la entrega más cercana a "start" y la más lejana.
 * Con "farFirst" es el mismo camino al revés: sale directo a la más lejana y va entregando de regreso, para terminar cerca.
 * Mide en línea recta: no sabe de bahías ni de montañas (por ejemplo, Miches y Samaná).
 * Si algún día hace falta, se cambia "roadKm" por tiempos reales de un servicio de mapas.
 */
export function orderStops(start: Point, stops: Point[], farFirst: boolean): number[] {
  if (stops.length < 2) return stops.map((_, index) => index);
  const km = stops.map((from) => stops.map((to) => roadKm(from, to)));
  const away = stops.map((stop) => roadKm(start, stop));
  const byDistance = stops.map((_, index) => index).sort((first, second) => away[first] - away[second]);
  const near = byDistance[0];
  const far = byDistance[byDistance.length - 1];
  const middle = byDistance.slice(1, -1);
  const length = (path: number[]) => path.reduce((total, stop, index) => total + (index ? km[path[index - 1]][stop] : 0), 0);

  // Dos comienzos: ir siempre al más cercano, e ir metiendo cada parada donde menos desvía.
  const nearest = [near];
  const left = new Set(middle);
  while (left.size) {
    const last = nearest[nearest.length - 1];
    const next = [...left].reduce((best, stop) => km[last][stop] < km[last][best] ? stop : best);
    nearest.push(next);
    left.delete(next);
  }
  nearest.push(far);
  const inserted = [near, far];
  for (const stop of [...middle].reverse()) {
    let best = { at: 1, extra: Infinity };
    for (let at = 1; at < inserted.length; at += 1) {
      const extra = km[inserted[at - 1]][stop] + km[stop][inserted[at]] - km[inserted[at - 1]][inserted[at]];
      if (extra < best.extra) best = { at, extra };
    }
    inserted.splice(best.at, 0, stop);
  }

  // Mejora cada uno moviendo o invirtiendo tramos, sin tocar la primera ni la última, hasta que ningún cambio ahorre camino.
  function improve(path: number[]) {
    for (let improved = true; improved;) {
      improved = false;
      for (let from = 1; from < path.length - 1; from += 1) {
        for (let to = from; to < path.length - 1; to += 1) {
          const before = path[from - 1];
          const after = path[to + 1];
          const old = km[before][path[from]] + km[path[to]][after];
          if (to > from && km[before][path[to]] + km[path[from]][after] < old - 1e-9) {
            path.splice(from, to - from + 1, ...path.slice(from, to + 1).reverse());
            improved = true;
            continue;
          }
          if (to - from > 2) continue;
          const block = path.slice(from, to + 1);
          const rest = [...path.slice(0, from), ...path.slice(to + 1)];
          const saved = old - km[before][after];
          for (let at = 1; at < rest.length; at += 1) {
            if (km[rest[at - 1]][block[0]] + km[block[block.length - 1]][rest[at]] - km[rest[at - 1]][rest[at]] < saved - 1e-9) {
              rest.splice(at, 0, ...block);
              path.splice(0, path.length, ...rest);
              improved = true;
              break;
            }
          }
        }
      }
    }
    return path;
  }
  const options = [improve(nearest), improve(inserted)];
  const best = length(options[0]) <= length(options[1]) ? options[0] : options[1];
  return farFirst ? best.reverse() : best;
}

export type OutsideRoute = { /** Para dónde va la ruta. */ main: string; stops: { delivery: Delivery; place: string; /** Lo que se rodaría de más. */ km: number }[] };
/** Entregas a menos de esto son de la misma zona. */
const sameZoneKm = 60;
/** Desvío, de ida y vuelta, desde el que un cliente no es de la ruta. */
const longDetourKm = 100;
/**
 * Los clientes que no quedan en la ruta: van para La Altagracia y uno está en Santiago.
 * Agrupa las entregas por ruta y cercanía; la ruta es del grupo más grande, y los demás se miden por lo que alargan el viaje.
 * Quien queda de camino no la alarga, aunque sea de otra provincia.
 */
export function outsideRoute(start: Point, deliveries: Delivery[]): OutsideRoute | null {
  const placed = deliveries.flatMap((delivery) => { const point = placeOf(delivery); return point ? [{ delivery, point }] : []; });
  type Group = typeof placed;
  // «SUR 1» y «SUR 3» son el mismo viaje.
  const family = ({ route }: Delivery) => route === "SIN RUTA" ? null : route.replace(/\s*\d+$/, "");
  const together = (one: Group[number], other: Group[number]) => roadKm(one.point, other.point) <= sameZoneKm || family(one.delivery) !== null && family(one.delivery) === family(other.delivery);
  const groups: Group[] = [];
  for (const stop of placed) {
    const near = groups.filter((group) => group.some((other) => together(other, stop)));
    for (const group of near) groups.splice(groups.indexOf(group), 1);
    groups.push([...near.flat(), stop]);
  }
  if (groups.length < 2) return null;
  const distance = (group: Group) => Math.min(...group.map(({ point }) => roadKm(start, point)));
  const largest = (list: Group[]) => [...list].sort((one, other) => other.length - one.length || distance(one) - distance(other))[0];
  // Los que están donde se sale no dicen para dónde va la ruta, salvo que sean casi todos.
  const home = groups.filter((group) => distance(group) <= sameZoneKm);
  const away = groups.filter((group) => !home.includes(group));
  const farthest = away.length > 0 ? largest(away) : null;
  const local = home.length > 0 ? largest(home) : null;
  const main = farthest && (!local || local.length < farthest.length * 3) ? farthest : local!;
  const trip = (list: Group) => {
    const path = [start, ...orderStops(start, list.map(({ point }) => point), false).map((index) => list[index].point), start];
    return path.reduce((total, point, index) => total + (index ? roadKm(path[index - 1], point) : 0), 0);
  };
  const base = trip(main);
  const placeName = ({ delivery }: Group[number]) => delivery.province ?? delivery.route;
  const stops = groups.filter((group) => group !== main).flatMap((group) => {
    const km = Math.round((trip([...main, ...group]) - base) / 10) * 10;
    return km >= longDetourKm ? group.map((stop) => ({ delivery: stop.delivery, place: placeName(stop), km })) : [];
  });
  if (stops.length === 0) return null;
  const names = main.map(placeName);
  return { main: [...names].sort((one, other) => names.filter((name) => name === other).length - names.filter((name) => name === one).length)[0], stops };
}

// "Palacio Presidencial" no aparece con ese nombre en el buscador de mapas.
export const palace = { name: "Palacio Nacional, Santo Domingo", lat: 18.4746, lng: -69.8982 };
export type Start = Point & { name: string; day?: string };
export const startKey = "winkel-route-start";
export const hereName = "Donde estoy";
const isStart = (value: unknown): value is Start => typeof value === "object" && value !== null
  && typeof (value as Start).name === "string" && Number.isFinite((value as Start).lat) && Number.isFinite((value as Start).lng);
/** De dónde dijo que sale, guardado en este teléfono. */
export function savedStart(): Start | null {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(startKey) ?? "null");
    // "Donde estoy" solo sirve el mismo día: mañana saldrá de otro lugar.
    return isStart(saved) && (saved.name !== hereName || saved.day === new Date().toDateString()) ? saved : null;
  } catch { return null; }
}

/** Un punto pegado a mano: "18.47, -69.89" o un enlace de Google Maps que lo trae escrito. */
export function parsePoint(text: string): Point | null {
  let plain = text;
  try { plain = decodeURIComponent(text); } catch { /* se busca en el texto tal como está */ }
  const match = plain.match(/!3d(-?\d+\.\d+)!4d(-?\d+\.\d+)/) ?? plain.match(/(-?\d{1,2}\.\d{3,})\s*,\s*\+?(-?\d{1,3}\.\d{3,})/);
  return match ? { lat: Number(match[1]), lng: Number(match[2]) } : null;
}

export const inCountry = ({ lat, lng }: Point) => lat >= 17.3 && lat <= 20.1 && lng >= -72.1 && lng <= -68.2;

const target = (delivery: Delivery) => {
  const place = placeOf(delivery);
  return place?.exact ? `${place.lat},${place.lng}` : `${delivery.address}, República Dominicana`;
};
export const mapsLink = (delivery: Delivery) => `https://www.google.com/maps/dir/?${new URLSearchParams({ api: "1", destination: target(delivery), travelmode: "driving" })}`;
/** Google Maps acepta hasta 9 paradas antes del destino: la ruta se abre por tramos. */
export const stopsPerLink = 10;
export function routeLinks(start: Point, deliveries: Delivery[]) {
  const links: string[] = [];
  for (let from = 0; from < deliveries.length; from += stopsPerLink) {
    const part = deliveries.slice(from, from + stopsPerLink);
    links.push(`https://www.google.com/maps/dir/?${new URLSearchParams({
      api: "1", travelmode: "driving",
      origin: from ? target(deliveries[from - 1]) : `${start.lat},${start.lng}`,
      destination: target(part[part.length - 1]),
      ...(part.length > 1 ? { waypoints: part.slice(0, -1).map(target).join("|") } : {}),
    })}`);
  }
  return links;
}

/** Los mensajes salen siempre con la dirección pública: el cliente no puede abrir "localhost". */
export const publicSite = () => {
  const site = process.env.NEXT_PUBLIC_SITE_URL ?? "";
  // La dirección oficial lleva "www", aunque la variable se haya guardado sin él.
  return /^https:\/\//.test(site) ? site.replace(/\/$/, "").replace("//winkel.com.do", "//www.winkel.com.do") : "https://www.winkel.com.do";
};
/** Cuándo se entrega, tal como lo lee el cliente: «hoy», «el viernes 2 de enero» o lo que se escriba. Sin enlaces ni saltos de línea. */
export const longestDay = 60;
export const cleanDay = (text: string) => {
  const day = text.replace(/\s+/g, " ").trim().replace(/[.\s]+$/, "");
  return day.length > 0 && day.length <= longestDay && !/https?:|www\.|\.[a-z]{2,}\//i.test(day) ? day : "";
};
export const locationText = (name: string, number: number, day: string, token: string) =>
  `Hola, ${name}. Somos Winkel. Tu pedido N.º ${number} sale para entrega ${day}. Toca este enlace y envíanos la ubicación donde lo vas a recibir, para llegar más rápido: ${publicSite()}/ubicacion/${token}`;

/** Minutos que tarda en llegar, de 5 en 5: despacio dentro de la ciudad y más rápido por carretera. */
export function arrivalMinutes(from: Point, to: Point) {
  const km = roadKm(from, to);
  return Math.max(5, Math.ceil((3 + Math.min(km, 8) * 3 + Math.max(0, km - 8) * 1.2) / 5) * 5);
}
/** Ya termina en punto: «3:40 p. m.» */
export const clockTime = (at: string) => new Intl.DateTimeFormat("es-DO", { hour: "numeric", minute: "2-digit", timeZone: "America/Santo_Domingo" }).format(new Date(at));
/** Lo manda el delivery desde su propio WhatsApp. Dice cuánto falta, nunca por dónde va. */
export function onWayText(name: string, driver: string, number: number, eta: string | null) {
  const minutes = eta ? Math.max(5, Math.ceil((new Date(eta).getTime() - Date.now()) / 300_000) * 5) : null;
  return `Hola, ${name}. Soy ${driver}, del delivery de Winkel. Ya voy de camino a llevarle su pedido N.º ${number}.${minutes && eta ? ` Tiempo estimado de llegada: ${minutes >= 60 ? `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}` : `${minutes} minutos`}, cerca de las ${clockTime(eta)}` : ""} Por favor, esté pendiente.`;
}

/** Por si ya le había avisado y marcó a ese cliente por error. */
export const offWayText = (name: string, driver: string, number: number) => `Hola, ${name}. Soy ${driver}, del delivery de Winkel. Disculpe: le avisé por error que iba de camino con su pedido N.º ${number}. Le escribo cuando salga hacia allá.`;

/** Para que WhatsApp no bloquee el número, la ubicación se pide a pocos clientes cada vez. */
export const maxLocationAsk = 5;
