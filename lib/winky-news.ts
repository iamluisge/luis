import type { Language } from "@/lib/i18n";
import type { OfferKind } from "@/lib/offers";

/** Un precio que cambió en un pedido. */
export type PriceChange = { product_id: string; product_name: string; old_price: number; new_price: number; offer_kind: OfferKind | null };
/** Lo que devuelve "price_news". */
export type PriceNews = PriceChange & { id: string };
/** Un artículo de la lista de deseos: "stock" es lo que hay ahora mismo. */
export type StockAlert = { id: string; variant_id: string; product_id: string; product_name: string; color: string; design: string; size: string; stock: number };

/** Varios cambios del mismo producto son uno: del primer precio al último. Si volvió al de antes, no se menciona. */
export function mergePrices<Change extends PriceChange>(changes: Change[]): Change[] {
  const merged = new Map<string, Change>();
  for (const change of changes) {
    const before = merged.get(change.product_id);
    merged.set(change.product_id, before ? { ...change, old_price: before.old_price } : change);
  }
  return [...merged.values()].filter((change) => Number(change.old_price) !== Number(change.new_price));
}

type Lines = {
  prices: string;
  changed: (name: string, before: string, now: string) => string;
  offer: (name: string, before: string, now: string) => string;
  clearance: (name: string, before: string, now: string) => string;
  pricesEnd: string;
  guest: string;
  back: (names: string, many: boolean) => string;
  more: (count: number) => string;
};
const pesos = (amount: number) => `${Number(amount).toLocaleString("en-US", { maximumFractionDigits: 2 })} pesos`;
const lines: Record<Language, Lines> = {
  es: {
    prices: "¡Traigo noticias de tu carrito!",
    changed: (name, before, now) => `${name} costaba ${before} y ahora cuesta ${now}.`,
    offer: (name, before, now) => `¡${name} entró en oferta! Costaba ${before} y ahora cuesta ${now}.`,
    clearance: (name, before, now) => `¡${name} entró en liquidación! Costaba ${before} y ahora cuesta ${now}.`,
    pricesEnd: "Revisa tu carrito, por favor.",
    guest: "¡Traigo noticias de tu carrito! Cambió el precio de algo que habías elegido. Míralo aquí, por favor.",
    back: (names, many) => `¡Guau, buenas noticias! ${names} ${many ? "están disponibles" : "está disponible"} otra vez. ¡Corre, antes de que se agote!`,
    more: (count) => `${count} más`,
  },
  en: {
    prices: "I have news about your cart!",
    changed: (name, before, now) => `${name} was ${before} and is now ${now}.`,
    offer: (name, before, now) => `${name} is on sale! It was ${before} and is now ${now}.`,
    clearance: (name, before, now) => `${name} is on clearance! It was ${before} and is now ${now}.`,
    pricesEnd: "Please check your cart.",
    guest: "I have news about your cart! The price of something you picked has changed. Please take a look here.",
    back: (names, many) => `Woof, good news! ${names} ${many ? "are" : "is"} back in stock. Hurry, before it sells out!`,
    more: (count) => `${count} more`,
  },
  ht: {
    prices: "Mwen pote nouvèl sou panye ou!",
    changed: (name, before, now) => `${name} te koute ${before}, kounye a li koute ${now}.`,
    offer: (name, before, now) => `${name} an pwomosyon! Li te koute ${before}, kounye a li koute ${now}.`,
    clearance: (name, before, now) => `${name} an likidasyon! Li te koute ${before}, kounye a li koute ${now}.`,
    pricesEnd: "Tanpri, gade panye ou.",
    guest: "Mwen pote nouvèl sou panye ou! Pri yon bagay ou te chwazi chanje. Tanpri, gade l isit la.",
    back: (names) => `Wouf, bon nouvèl! ${names} disponib ankò. Fè vit, anvan li fini!`,
    more: (count) => `${count} lòt`,
  },
};
const spoken = 3;

/** Lo que Winky dice en voz alta cuando cambian los precios de un carrito. El servidor arma el mismo texto antes de ponerle voz. */
export function pricesSpeech(language: Language, changes: PriceChange[]) {
  const say = lines[language];
  const told = changes.slice(0, spoken).map((change) => say[change.offer_kind ?? "changed"](change.product_name, pesos(change.old_price), pesos(change.new_price)));
  return [say.prices, ...told, ...(changes.length > spoken ? [`+ ${say.more(changes.length - spoken)}.`] : []), say.pricesEnd].join(" ");
}
/** Sin cuenta no se dicen los precios: se leen en la pantalla. */
export const guestSpeech = (language: Language) => lines[language].guest;

export function backSpeech(language: Language, alerts: Pick<StockAlert, "product_name">[]) {
  const names = [...new Set(alerts.map((alert) => alert.product_name))];
  const told = names.length > spoken ? [...names.slice(0, spoken), lines[language].more(names.length - spoken)] : names;
  return lines[language].back(language === "ht" ? told.join(", ").replace(/, ([^,]*)$/, " ak $1") : new Intl.ListFormat(language).format(told), names.length > 1);
}
