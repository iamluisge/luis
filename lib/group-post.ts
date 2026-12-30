/** El texto con que un producto se publica en el grupo de WhatsApp, y las fotos que lleva. */
export type PostProduct = {
  id: string;
  name: string;
  retail_price: number | null;
  inventory_variants: { color: string; design: string; size: string; stock: number }[];
  inventory_wholesale_tiers: { min_quantity: number; price: number }[];
};
export type PostEmojis = { left: string; right: string };
export const groupName = "Winkel Grupo Publicación";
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

export function postText(product: PostProduct, { left, right }: PostEmojis) {
  const [first, ...more] = pricesOf(product).map((price) => amount(price ?? 0));
  return [
    `${left}NUEVA COLECCIÓN${right}`,
    sizeLine(product),
    `${product.name.trim().toUpperCase()} ${first}`,
    ...more.map((price, index) => `*DESDE ${quantities[index + 1]} PAQUETES EN ADELANTE ${price}`),
    `🥰PRECIO AL DETALLE ${amount(product.retail_price ?? 0)}🥰`,
    "👇🏼‼️UNICO CONTACTO PARA PEDIDOS‼️👇🏼",
    "👩🏼‍💻 849-467-4000",
    "LINK DIRECTO AL CHAT DE LA VENDEDORA👇🏼\nhttps://wa.me/18494674000",
    "PAGINA WEB ⏬",
    "WWW.WINKEL.COM.DO",
  ].filter(Boolean).join("\n\n");
}
