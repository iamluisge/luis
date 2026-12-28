/** Las maneras en que Winky llega al centro; cada una tiene su tira de cuatro poses y su movimiento en globals.css, y su sonido en public/winky/sonidos (BigSoundBank, CC0; corriendo dice «¡Aquí voy, vieja!» y con la paila en llamas grita «¡Fuego, Charo, fuego!», con su voz, y el dembow del baile, la sirena, el dembow de «En tiempo», el pregón de los palitos y la camioneta destartalada son propios). */
export const arrivals = ["corre", "salta", "gira", "paracaidas", "moto", "carro", "pony", "caballo", "patineta", "patines", "zorro", "marchanta", "gallo", "baila", "paila", "palito", "chatarra", "tiempo", "gato"] as const;
/** De policía solo llega cuando alguien lleva rato sin trabajar: no entra en la rifa. */
export const allArrivals = [...arrivals, "policia"] as const;
export type Arrival = typeof allArrivals[number];
export const arrivalNames: Record<Arrival, string> = {
  corre: "Corriendo", salta: "Saltando", gira: "Dando vueltas", paracaidas: "En paracaídas", moto: "En moto", carro: "En carro", pony: "En pony", caballo: "A caballo", patineta: "En patineta", patines: "En patines",
  zorro: "Con capa y espada", marchanta: "De marchanta", gallo: "Huyendo del gallo", baila: "Perreando", paila: "Con la paila en llamas", policia: "De policía", palito: "Vendiendo palitos de coco", chatarra: "Comprando hierro viejo", tiempo: "Bailando «En tiempo, bo bo bo»", gato: "Peleando con un gato gordo",
};
/** Lo que tarda en llegar al centro. La marchanta camina y pregona; perreando, suenan cuatro compases; con la paila, alcanza a gritar. */
export const arrivalMs = (arrival: Arrival) => arrival === "marchanta" ? 4000 : arrival === "policia" ? 4000 : arrival === "palito" ? 5000 : arrival === "chatarra" ? 6500 : arrival === "gato" ? 4100 : arrival === "tiempo" ? 4500 : arrival === "baila" ? 4300 : arrival === "paila" ? 3700 : 3000;
const bagKey = "winkel-winky-llegadas";

/** Sale de todas las maneras antes de repetir una. */
export function nextArrival(): Arrival {
  const saved = (window.localStorage.getItem(bagKey) ?? "").split(",");
  const left = arrivals.filter((arrival) => saved.includes(arrival));
  const last = saved.find((item) => item.startsWith("="))?.slice(1);
  const bag = left.length > 0 ? left : arrivals.filter((arrival) => arrival !== last);
  const chosen: typeof arrivals[number] = bag[Math.floor(Math.random() * bag.length)];
  window.localStorage.setItem(bagKey, [...bag.filter((arrival) => arrival !== chosen), `=${chosen}`].join(","));
  return chosen;
}
