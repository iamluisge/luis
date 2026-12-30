/** Las maneras en que Winky llega al centro; cada una tiene su tira de cuatro poses y su movimiento en globals.css, y su sonido en public/winky/sonidos, donde siempre dice algo con su voz (los ruidos son de BigSoundBank, CC0, o propios; la música del violín, el dembow, la sirena y los pregones son propios). */
/** Las payasadas: una frase al empezar y el remate cuando le pasa el desastre. Su movimiento está en app/winky-gags.css. */
export const gags = ["chicle", "astronauta", "surf", "pesca", "maga", "sonambula", "pesas", "boxeo", "helado", "hula", "monociclo", "pulpo", "detective", "domino", "rockera", "pizza", "momia", "aspiradora", "pelota", "mosquito"] as const;
const isGag = (arrival: string) => (gags as readonly string[]).includes(arrival);
export const arrivals = [...gags, "corre", "salta", "gira", "paracaidas", "moto", "carro", "pony", "caballo", "patineta", "patines", "guagua", "guineo", "hormiga", "zorro", "marchanta", "gallo", "baila", "paila", "palito", "chatarra", "tiempo", "gato", "chancla", "luna", "hombro", "margaret"] as const;
/** Estas no entran en la rifa: de policía solo llega cuando alguien lleva rato sin trabajar; con el violín, por un carrito vacío, celebrando, al enviarse el pedido, en el carrito, al poner lo primero, con el megáfono, cuando hay ofertas nuevas, y la de Año Nuevo, del 1 al 10 de enero. */
export const allArrivals = [...arrivals, "policia", "violin", "fiesta", "carrito", "megafono", "anonuevo"] as const;
export type Arrival = typeof allArrivals[number];
export const arrivalNames: Record<Arrival, string> = {
  corre: "Corriendo", salta: "Saltando", gira: "Dando vueltas", paracaidas: "En paracaídas", moto: "En moto", carro: "En carro", pony: "En pony", caballo: "A caballo", patineta: "En patineta", patines: "En patines", hormiga: "Hormiga y Arenita la tienen de vuelta y media", guagua: "Cobrando en la guagua", guineo: "Resbalando con el guineo",
  zorro: "Con capa y espada", marchanta: "De marchanta", gallo: "Huyendo de Pititi", baila: "Perreando", paila: "Con la paila en llamas", policia: "De policía", palito: "Vendiendo palitos de coco", chatarra: "Comprando hierro viejo", tiempo: "Bailando «En tiempo, bo bo bo»", gato: "Peleando con Bacalola", chancla: "De mamá con la chancla", luna: "Molestando a la gata Luna", hombro: "Cantando «Dame hombro»", margaret: "Margaret, la más barrial", violin: "Llorando con el violín", megafono: "Pregonando ofertas con el megáfono", fiesta: "Celebrando con fuegos artificiales", carrito: "Estrenando el carrito", anonuevo: "Feliz Año Nuevo 2027",
  chicle: "Con el chicle gigante", astronauta: "De astronauta", surf: "Surfeando", pesca: "Pescando un zapato", maga: "De maga con la gallina", sonambula: "Sonámbula", pesas: "Levantando pesas", boxeo: "Boxeando", helado: "Con la torre de helado", hula: "Con el hula-hula", monociclo: "Malabares con plátanos", pulpo: "Buceando con el pulpo", detective: "De detective", domino: "Jugando dominó", rockera: "Rockera", pizza: "Haciendo pizza", momia: "Enredada en papel higiénico", aspiradora: "Peleando con la aspiradora", pelota: "Jugando pelota", mosquito: "Persiguiendo un mosquito",
};
/** Lo que tarda en llegar al centro. La marchanta camina y pregona; perreando, suenan cuatro compases; con la paila, alcanza a gritar. */
export const arrivalMs = (arrival: Arrival) => isGag(arrival) ? 6800 : arrival === "marchanta" ? 4000 : arrival === "policia" ? 4000 : arrival === "palito" ? 5000 : arrival === "chatarra" ? 6500 : arrival === "gato" ? 4100 : arrival === "chancla" ? 4600 : arrival === "luna" ? 7000 : arrival === "carrito" ? 3000 : arrival === "margaret" ? 8800 : arrival === "hombro" ? 4600 : arrival === "guineo" ? 5000 : arrival === "hormiga" ? 6400 : arrival === "guagua" ? 4700 : arrival === "violin" ? 6900 : arrival === "fiesta" ? 5900 : arrival === "anonuevo" ? 6200 : arrival === "megafono" ? 4800 : arrival === "tiempo" ? 4500 : arrival === "baila" ? 4300 : arrival === "paila" ? 3700 : 3000;
const bagKey = "winkel-winky-llegadas-2";

/** Las que el dueño desactivó, según lo último que supo este dispositivo (lib/winky-off.ts lo pregunta). */
const offKey = "winkel-winky-apagadas";
export const saveOff = (off: string[]) => window.localStorage.setItem(offKey, off.join());
export const isOff = (arrival: Arrival) => (window.localStorage.getItem(offKey) ?? "").split(",").includes(arrival);
/** Si queda alguna activa para pasar por la tienda. */
export const someArrivals = () => arrivals.some((arrival) => !isOff(arrival));

/** Sale de todas las maneras antes de repetir una. Lo recuerda cada dispositivo. */
export function nextArrival(): Arrival {
  const saved = (window.localStorage.getItem(bagKey) ?? "").split(",");
  const active = arrivals.filter((arrival) => !isOff(arrival));
  // Con todas desactivadas, sus avisos tienen que llegar igual.
  if (active.length === 0) return "corre";
  const left = active.filter((arrival) => saved.includes(arrival));
  const last = saved.find((item) => item.startsWith("="))?.slice(1);
  const bag = left.length > 0 ? left : active;
  // Al empezar otra vuelta no abre con la misma que cerró la anterior.
  const others = bag.filter((arrival) => arrival !== last);
  const choices = others.length > 0 ? others : bag;
  const chosen = choices[Math.floor(Math.random() * choices.length)];
  window.localStorage.setItem(bagKey, [...bag.filter((arrival) => arrival !== chosen), `=${chosen}`].join(","));
  return chosen;
}
