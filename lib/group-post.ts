/** El texto con que un producto se publica en el grupo de WhatsApp, y las fotos que lleva. */
export type PostProduct = {
  id: string;
  name: string;
  retail_price: number | null;
  /** El precio de oferta al por mayor, si está en oferta ahora mismo. */
  wholesale_offer_price?: number | null;
  /** No sale en la aplicación: solo se aparta por la página web. */
  app_blocked?: boolean;
  inventory_variants: { color: string; design: string; size: string; stock: number }[];
  inventory_wholesale_tiers: { min_quantity: number; price: number }[];
};
export type PostEmojis = { left: string; right: string };
/** Los grupos donde se puede publicar, en el orden en que se publica. "name": cómo se reconoce en WhatsApp, sin tildes ni mayúsculas. */
export const postGroups: { key: string; short: string; name: RegExp }[] = [
  ...Array.from({ length: 24 }, (_, index) => ({ key: `winkel-${index + 1}`, short: `Grupo ${index + 1}`, name: new RegExp(`^winkel grupo ${index + 1}(?!\\d)`) })),
  { key: "yanges", short: "Yange's", name: /yange.?s/ },
];
/** Con estas palabras WhaTicket los devuelve todos. */
export const groupSearches = ["winkel grupo", "yange"];
/** Cuántos grupos salen a la vez. Los demás esperan su tanda. */
export const waveSize = 5;
/** Los grupos repartidos en tandas, en su orden. */
export const wavesOf = <Item,>(items: Item[]) => Array.from({ length: Math.ceil(items.length / waveSize) }, (_, index) => items.slice(index * waveSize, (index + 1) * waveSize));
/** Los mensajes escritos a mano: dónde se guardan sus fotos y hasta cuánto llevan. */
export const groupPhotoBucket = "group-photos";
export const maxMessagePhotos = 10;
/** Un solo video por mensaje, en MP4. WhatsApp no recibe como video los que pasan de 16 MB. */
export const maxVideoBytes = 16 * 1024 * 1024;
export const isVideo = (path: string) => /\.mp4$/.test(path);
export const maxMessage = 4000;
/** Lo que se sabe de un grupo en WhaTicket. "name" null: no está. */
export type FoundGroup = { key: string; name: string | null; lastReceived: string | null };
/** WhaTicket solo deja escribir en un chat donde alguien haya escrito en los últimos 7 días. */
export const canPost = ({ name, lastReceived }: FoundGroup) => name !== null && lastReceived !== null && Date.now() - Date.parse(lastReceived) < 7 * 24 * 3600_000;
export const defaultEmojis: PostEmojis = { left: "🎄", right: "🎄" };

const sizeOrder = ["XS", "S", "S/M", "M", "L", "L/XL", "XL", "2XL", "3XL", "4XL"];
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").trim().toUpperCase();
const amount = (value: number) => `$${Number(value).toLocaleString("en-US", { maximumFractionDigits: 2 })}`;
const quantities = [1, 3, 6, 12];
const pricesOf = (product: PostProduct) => quantities.map((from) => product.inventory_wholesale_tiers.find((tier) => tier.min_quantity === from)?.price);

/** Lo que se puede apartar ahora mismo: lo apartado ya está descontado de las existencias. */
const available = (product: PostProduct) => product.inventory_variants.filter((variant) => variant.stock > 0);

/** Cuántos quedan, contando todos sus colores y tallas. */
export const unitsLeft = (product: PostProduct) => available(product).reduce((total, variant) => total + variant.stock, 0);

/** Por qué un producto no se puede publicar, o "" si está listo. */
export function postProblem(product: PostProduct, hasPhotos: boolean) {
  if (available(product).length === 0) return "No tiene existencia";
  if (product.retail_price === null || pricesOf(product).some((price) => price === undefined)) return "Le faltan precios";
  return hasPhotos ? "" : "Sin fotos disponibles";
}

/**
 * Los próximos que tocan: primero lo que nunca se ha publicado, empezando por lo más nuevo, y si no alcanza se completa con lo que se publicó hace más tiempo.
 * "posted": cuándo salió cada uno por última vez.
 */
export function nextPosts<Item extends { id: string; created_at: string }>(products: Item[], posted: Record<string, string>, count: number) {
  const fresh = products.filter(({ id }) => !posted[id]).sort((one, other) => Date.parse(other.created_at) - Date.parse(one.created_at));
  const again = products.filter(({ id }) => posted[id]).sort((one, other) => Date.parse(posted[one.id]) - Date.parse(posted[other.id]));
  return { items: [...fresh, ...again].slice(0, count), fresh: Math.min(count, fresh.length) };
}

/** Solo las fotos de los colores o diseños que quedan. Una foto que no es de ningún color vale para todos. */
export function postPhotos<Photo extends { color: string }>(product: PostProduct, photos: Photo[]) {
  const left = new Set(available(product).map((variant) => plain(variant.color || variant.design)));
  return photos.filter((photo) => !photo.color || left.has(plain(photo.color)));
}

function sizeLine(product: PostProduct) {
  const place = (size: string) => sizeOrder.indexOf(size);
  const sizes = [...new Set(available(product).map((variant) => variant.size.trim().toUpperCase()).filter(Boolean))].sort((one, other) =>
    place(one) >= 0 && place(other) >= 0 ? place(one) - place(other) : one.localeCompare(other, "es", { numeric: true }));
  if (sizes.length === 0) return "";
  if (sizes.length === 1 && /^(TALLA UNICA|UNICA|ONE SIZE)$/.test(plain(sizes[0]))) return "(ONE SIZE - TALLA UNICA)";
  return `(TALLA ${sizes.map((size) => size.replace(/^TALLA\s+/, "")).join(", ")})`;
}

/** El precio de oferta y el de antes, que es el primero al por mayor. Null si no está en oferta. */
export function groupOffer(product: PostProduct) {
  const before = pricesOf(product)[0];
  const price = product.wholesale_offer_price;
  return price != null && before !== undefined && price < before ? { price, before } : null;
}

export const postTitle = (product?: PostProduct) => product && groupOffer(product) ? "OFERTA" : "NUEVA COLECCIÓN";

/**
 * Lo último en el texto de un producto que no sale en la aplicación.
 * Dice «desde tu navegador» porque, a quien tiene la aplicación, el enlace de la página se le abre en ella.
 */
export const outOfAppNotice = "🚫 *No disponible en la app. Apártalo en la página web, desde tu navegador.* 🚫";

export function postText(product: PostProduct, { left, right }: PostEmojis) {
  const offer = groupOffer(product);
  const name = product.name.trim().toUpperCase();
  const [first, ...more] = pricesOf(product).map((price) => amount(price ?? 0));
  return [
    `${left}${postTitle(product)}${right}`,
    sizeLine(product),
    // La oferta solo dice su precio y el de antes. Entre ~ ~ WhatsApp lo pone tachado.
    ...(offer ? [name, `*PRECIO DE OFERTA ${amount(offer.price)}*`, `ANTES ~${amount(offer.before)}~`] : [
      `${name} ${first}`,
      ...more.map((price, index) => `*DESDE ${quantities[index + 1]} PAQUETES EN ADELANTE ${price}`),
      `🥰PRECIO AL DETALLE ${amount(product.retail_price ?? 0)}🥰`,
    ]),
    "👇🏼‼️UNICO CONTACTO PARA PEDIDOS‼️👇🏼",
    "👩🏼‍💻 849-467-4000",
    "LINK DIRECTO AL CHAT DE LA VENDEDORA👇🏼\nhttps://wa.me/18494674000",
    "PAGINA WEB ⏬",
    "WWW.WINKEL.COM.DO",
    product.app_blocked ? outOfAppNotice : "",
  ].filter(Boolean).join("\n\n");
}

/** El cierre: lo último que sale en los grupos, en este orden. Cada foto lleva su texto pegado, en un solo mensaje. */
export const closingMessages = [
  {
    photo: "/grupos/cierre-delivery.jpg",
    text: `🚐RECIBE EN LA COMODIDAD DE TU CASA O NEGOCIO CON NUESTROS MENSAJEROS Y PAGAS AL RECIBIR🚐

TE APARTAMOS LA MERCANCIA POR 9 DÍAS 😉

👇🏼‼️UNICO CONTACTO PARA PEDIDOS‼️👇🏼

👩🏼‍💻849-467-4000👩🏾‍💻

LINK DIRECTO AL CHAT DE LA VENDEDORA👇🏼
https://wa.me/18494674000`,
  },
  {
    photo: "/grupos/cierre-descuento.jpg",
    text: `APROVECHA UN 5% DE DESCUENTO A PARTIR DE 10 MIL PESOS EN PEDIDOS + ENVÍO GRATIS 😍

🥰APLICA PARA TODA LA TIENDA INCLUYENDO DETERGENTES 🥰`,
  },
  {
    photo: "/grupos/cierre-apartar.jpg",
    text: `🛍️ ¡Apartar nunca fue tan fácil!🤖

Haz tus apartados desde nuestra web, con una vendedora o directamente con Winky, sin esperas. 🐾

🌐 www.winkel.com.do

📲 WhatsApp de ventas: https://wa.me/18494674000`,
  },
];
export const closingName = "Mensaje de cierre";
/** El texto que va pegado a esa foto, o "" si la foto sale sola. */
export const closingText = (photo: string) => closingMessages.find((message) => photo.endsWith(message.photo))?.text ?? "";
