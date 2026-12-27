/** Las maneras en que Winky llega al centro; cada una tiene su dibujo y su movimiento en globals.css, y su sonido en public/winky/sonidos (BigSoundBank, CC0). */
const arrivals = ["corre", "salta", "gira", "paracaidas", "moto", "carro", "pony", "caballo", "patineta", "patines", "zorro", "marchanta", "gallo"] as const;
export type Arrival = typeof arrivals[number];
/** Lo que tarda en llegar al centro. */
export const arrivalMs = 2200;
const bagKey = "winkel-winky-llegadas";

/** Sale de todas las maneras antes de repetir una. */
export function nextArrival(): Arrival {
  const saved = (window.localStorage.getItem(bagKey) ?? "").split(",");
  const left = arrivals.filter((arrival) => saved.includes(arrival));
  const last = saved.find((item) => item.startsWith("="))?.slice(1);
  const bag = left.length > 0 ? left : arrivals.filter((arrival) => arrival !== last);
  const chosen = bag[Math.floor(Math.random() * bag.length)];
  window.localStorage.setItem(bagKey, [...bag.filter((arrival) => arrival !== chosen), `=${chosen}`].join(","));
  return chosen;
}
