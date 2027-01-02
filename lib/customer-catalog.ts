import type { WholesaleOffers } from "@/lib/offers";
import type { publicCatalog } from "@/lib/public-catalog";
import { tierFor } from "@/lib/store-rules";

/** Lo que se le manda a un cliente por WhatsApp: solo lo que se puede apartar ahora mismo, con las fotos de lo que queda. */
export type CatalogOption = { id: string; name: string; stock: number; photo: string; /** Todas las suyas, si tiene más de una. */ photos?: string[] };
export type CatalogItem = { id: string; name: string; description: string; category: string; price: number; /** El de antes, si está en oferta. */ before: number | null; photos: string[]; options: CatalogOption[] };

export const catalogPath = "/catalogo";

/** Cómo se le enseñan los precios a quien recibe el enlace. "mayor": está registrado y los ve al por mayor de una vez, aunque se cobran así desde 6. "siempre": su cuenta ya compra al por mayor, desde uno. */
export type CatalogView = "retail" | "mayor" | "siempre";
/** El enlace solo decide qué precios se enseñan al abrir, que cualquiera ve al elegir 6: lo que se cobra lo decide la base de datos. */
export const catalogLink = (site: string, view: CatalogView) => `${site}${catalogPath}${view === "retail" ? "" : `?precios=${view}`}`;
export const catalogViewOf = (registered: boolean, priceType: string | null): CatalogView => !registered || priceType === "retail" ? "retail" : priceType === "wholesale" ? "siempre" : "mayor";

type Published = NonNullable<Awaited<ReturnType<typeof publicCatalog>>>["products"];

/** Lo apartado ya está descontado de las existencias. */
export function catalogItems(products: Published, now = Date.now()): CatalogItem[] {
  return products.flatMap((product) => {
    const left = product.variants.filter((variant) => variant.stock > 0);
    if (left.length === 0 || !(product.price > 0)) return [];
    const photosOf = (group: string) => product.photos.filter((photo) => photo.color === group).map((photo) => photo.url);
    const shared = photosOf("");
    const groups = [...new Set(left.map((variant) => variant.color || variant.design))];
    const own = [...new Set([...groups.flatMap(photosOf), ...shared])];
    const photos = own.length > 0 ? own : product.photos.map((photo) => photo.url);
    const onOffer = product.offerPrice !== undefined && Number(product.offerPrice) < product.price && (!product.offerEndsAt || Date.parse(product.offerEndsAt) > now);
    return [{
      id: product.id, name: product.name, description: product.description, category: product.category,
      price: onOffer ? Number(product.offerPrice) : product.price, before: onOffer ? product.price : null, photos,
      options: left.map((variant) => ({
        id: variant.id, stock: variant.stock,
        name: [variant.color, variant.design, variant.size].filter(Boolean).join(" · "),
        photo: photosOf(variant.color || variant.design)[0] ?? shared[0] ?? photos[0] ?? "",
        ...(variant.color || variant.design) && photosOf(variant.color || variant.design).length > 1 ? { photos: photosOf(variant.color || variant.design) } : {},
      })),
    }];
  });
}

/** Los precios al por mayor, como los entrega "customer_prices". */
export type WholesalePrices = { prices: Record<string, number[]>; offers?: WholesaleOffers };
/** Lo que cuesta cada uno. "units": cuántos lleva de ese artículo. Sin "wholesale", el precio al detalle. Es la misma cuenta que hace "price_order" en la base de datos. */
export const catalogPrice = (item: { id: string; price: number }, units: number, wholesale: WholesalePrices | null) =>
  wholesale ? Math.min(item.price, Number(wholesale.prices[item.id]?.[tierFor(units)] ?? item.price), Number(wholesale.offers?.[item.id]?.price ?? item.price)) : item.price;

export const catalogMessage = (name: string, link: string, view: CatalogView = "retail") => `¡Hola${name ? `, ${name}` : ""}! 👋 Este es el catálogo de *Winkel* con todo lo que hay disponible ahora mismo para apartar 🛍️

👉 ${link}

📸 Guarda las fotos que quieras, o publícalas en tu estado de WhatsApp.
✅ Elige lo que te guste y toca *Enviar mi pedido*.

${view === "siempre" ? "💰 Como ya eres cliente de Winkel, los precios te salen *al por mayor*."
  : view === "mayor" ? "💰 Como ya eres cliente de Winkel, ves los precios *al por mayor* de una vez. Se aplican desde *6 artículos*, variados o del mismo.\n📅 ¿No los tienes todos ahora? Aparta una parte y completa más adelante."
    : "💰 Los precios que ves son *al detalle*. Para comprar *al por mayor*, elige *6 artículos*, variados o del mismo, y los precios de todo el catálogo cambian solos.\n📅 ¿No los tienes todos ahora? Aparta una parte y completa más adelante."}`;

const orderTitle = "PEDIDO DEL CATÁLOGO";
const oneLine = (text: string) => text.replace(/[*\s]+/g, " ").trim();

/** Lo que el cliente manda por WhatsApp desde el catálogo. Sin emojis: al abrir WhatsApp desde el navegador llegan rotos. Winky lo lee con "readCatalogOrder": si cambia uno, cambia el otro. */
export const catalogOrderText = (lines: { name: string; option: string; quantity: number; amount: string }[], total: string, wholesale: boolean) =>
  `*${orderTitle}*\n\n${lines.map(({ name, option, quantity, amount }, index) => `*${index + 1}. ${oneLine(name)}*\n${option ? `${oneLine(option)}\n` : ""}Cantidad: ${quantity} | ${amount}`).join("\n\n")}\n\n*TOTAL AL ${wholesale ? "POR MAYOR" : "DETALLE"}: ${total}*`;

export type CatalogOrderLine = { name: string; option: string; quantity: number };
/** Los artículos de ese mensaje, o null si no es un pedido del catálogo. Lee también como se escribía antes, por quien dejó la página abierta. */
export function readCatalogOrder(body: string | null): CatalogOrderLine[] | null {
  if (!body || !body.includes(orderTitle) && !body.includes("Quiero apartar esto del catálogo:")) return null;
  const lines: CatalogOrderLine[] = [];
  for (const row of body.split("\n").map(oneLine)) {
    const old = row.match(/^(?:\S+ )?(\d{1,3}) × (.+)$/);
    const start = row.match(/^\d{1,3}\. (.+)$/);
    const amount = row.match(/^Cantidad: (\d{1,3})(?!\d)/);
    const last = lines.at(-1);
    if (old) lines.push({ name: old[2], option: "", quantity: Number(old[1]) });
    else if (start) lines.push({ name: start[1], option: "", quantity: 0 });
    else if (amount && last) last.quantity = Number(amount[1]);
    else if (row && last && !last.option && !/^(RD\$|TOTAL )/i.test(row)) last.option = row;
  }
  const read = lines.filter(({ quantity }) => quantity > 0);
  return read.length > 0 ? read : null;
}
