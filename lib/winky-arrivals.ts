/** Las maneras en que Winky llega al centro; cada una tiene su tira de cuatro poses y su movimiento en globals.css, y su sonido en public/winky/sonidos (BigSoundBank, CC0; corriendo dice «¡Aquí voy, vieja!» con su voz, y el dembow del baile es propio). */
const arrivals = ["corre", "salta", "gira", "paracaidas", "moto", "carro", "pony", "caballo", "patineta", "patines", "zorro", "marchanta", "gallo", "baila"] as const;
export type Arrival = typeof arrivals[number];
/** Lo que tarda en llegar al centro. La marchanta camina y pregona; perreando, suenan cuatro compases. */
export const arrivalMs = (arrival: Arrival) => arrival === "marchanta" ? 4000 : arrival === "baila" ? 4300 : 3000;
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
