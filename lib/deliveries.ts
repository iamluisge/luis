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
 * El orden que menos kilómetros recorre saliendo de "start" y terminando en la última entrega.
 * Mide en línea recta: no sabe de bahías ni de montañas (por ejemplo, Miches y Samaná).
 * Si algún día hace falta, se cambia "roadKm" por tiempos reales de un servicio de mapas.
 */
export function orderStops(start: Point, stops: Point[]): number[] {
  const points = [start, ...stops];
  const km = points.map((from) => points.map((to) => roadKm(from, to)));
  const length = (path: number[]) => path.reduce((total, stop, index) => total + (index ? km[path[index - 1]][stop] : 0), 0);

  // Dos comienzos: ir siempre al más cercano, e ir metiendo cada parada donde menos desvía.
  const nearest = [0];
  const left = new Set(stops.map((_, index) => index + 1));
  while (left.size) {
    const last = nearest[nearest.length - 1];
    const next = [...left].reduce((best, stop) => km[last][stop] < km[last][best] ? stop : best);
    nearest.push(next);
    left.delete(next);
  }
  const inserted = [0];
  for (const stop of [...nearest.slice(1)].sort((first, second) => km[0][second] - km[0][first])) {
    let best = { at: inserted.length, extra: km[inserted[inserted.length - 1]][stop] };
    for (let at = 1; at < inserted.length; at += 1) {
      const extra = km[inserted[at - 1]][stop] + km[stop][inserted[at]] - km[inserted[at - 1]][inserted[at]];
      if (extra < best.extra) best = { at, extra };
    }
    inserted.splice(best.at, 0, stop);
  }

  // Mejora cada uno moviendo o invirtiendo tramos hasta que ningún cambio ahorre camino.
  function improve(path: number[]) {
    for (let improved = true; improved;) {
      improved = false;
      for (let from = 1; from < path.length; from += 1) {
        for (let to = from; to < path.length; to += 1) {
          const before = path[from - 1];
          const after = path[to + 1];
          const old = km[before][path[from]] + (after === undefined ? 0 : km[path[to]][after]);
          if (to > from) {
            const turned = km[before][path[to]] + (after === undefined ? 0 : km[path[from]][after]);
            if (turned < old - 1e-9) {
              path.splice(from, to - from + 1, ...path.slice(from, to + 1).reverse());
              improved = true;
              continue;
            }
          }
          if (to - from > 2) continue;
          const block = path.slice(from, to + 1);
          const rest = [...path.slice(0, from), ...path.slice(to + 1)];
          const saved = old - (after === undefined ? 0 : km[before][after]);
          for (let at = 1; at <= rest.length; at += 1) {
            const next = rest[at];
            const added = km[rest[at - 1]][block[0]] + (next === undefined ? 0 : km[block[block.length - 1]][next] - km[rest[at - 1]][next]);
            if (added < saved - 1e-9) {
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
  return (length(options[0]) <= length(options[1]) ? options[0] : options[1]).slice(1).map((stop) => stop - 1);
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
export const locationText = (name: string, number: number, day: "hoy" | "mañana", token: string) =>
  `Hola, ${name}. Somos Winkel. Tu pedido N.º ${number} sale para entrega ${day}. Toca este enlace y envíanos la ubicación donde lo vas a recibir, para llegar más rápido: ${publicSite()}/ubicacion/${token}`;
