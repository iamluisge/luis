import type { publicCatalog } from "@/lib/public-catalog";

/** Lo que se le manda a un cliente por WhatsApp: solo lo que se puede apartar ahora mismo, con las fotos de lo que queda. */
export type CatalogOption = { id: string; name: string; stock: number; photo: string };
export type CatalogItem = { id: string; name: string; description: string; category: string; price: number; /** El de antes, si está en oferta. */ before: number | null; photos: string[]; options: CatalogOption[] };

export const catalogPath = "/catalogo";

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
      })),
    }];
  });
}

export const catalogMessage = (name: string, link: string) => `¡Hola${name ? `, ${name}` : ""}! 👋 Este es el catálogo de *Winkel* con todo lo que hay disponible ahora mismo para apartar 🛍️

👉 ${link}

📸 Guarda en tu galería las fotos que quieras.
✅ Elige lo que te guste y toca *Enviar a la vendedora*.`;
