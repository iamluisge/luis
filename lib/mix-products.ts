import type { Product } from "@/app/data/products";

/** Lo que se ve parecido cuenta como lo mismo, aunque sean categorías distintas. */
const alike: Record<string, string> = {
  "Ropa de mujer": "Ropa", "Ropa de hombre": "Ropa", "Ropa de niños": "Ropa", "Ropa unisex": "Ropa", "Ropa interior y pijamas": "Ropa",
  "Maletas y mochilas": "Bolsos y carteras",
  "Belleza y maquillaje": "Belleza", "Cuidado personal": "Belleza", Cabello: "Belleza",
  "Climatización y abanicos": "Electrodomésticos",
};
/** Hasta cuántos puestos atrás no se repite: así, con 2, 3 o 4 por fila, no queda al lado ni debajo de uno igual. */
const apart = 4;

/** Un número al azar, pero siempre el mismo para la misma semilla. */
function chance(text: string, seed: number) {
  let hash = scramble(seed);
  for (let index = 0; index < text.length; index += 1) hash = scramble(hash ^ text.charCodeAt(index));
  return (hash >>> 0) / 2 ** 32;
}
function scramble(value: number) {
  let hash = Math.imul((value + 0x6d2b79f5) | 0, 0x85ebca6b);
  hash = Math.imul(hash ^ (hash >>> 13), 0xc2b2ae35);
  return hash ^ (hash >>> 16);
}

/** El último orden: la tienda lo pide cada vez que cambia algo en pantalla. */
let last = { key: "", places: new Map<string, number>() };

/** Saltea los productos al azar para que se vean variados. Con la misma semilla salen igual: no se mueven mientras el cliente mira. */
export function mixProducts(products: Product[], seed: number): Product[] {
  const key = `${seed}:${products.map(({ id, category }) => id + category).join()}`;
  if (key !== last.key) last = { key, places: new Map(mix(products, seed).map(({ id }, place) => [id, place])) };
  return [...products].sort((first, second) => last.places.get(first.id)! - last.places.get(second.id)!);
}

function mix(products: Product[], seed: number): Product[] {
  const kinds = new Map<string, Product[]>();
  for (const product of products) {
    const kind = alike[product.category] ?? product.category;
    const list = kinds.get(kind);
    if (list) list.push(product);
    else kinds.set(kind, [product]);
  }
  const luck = new Map(products.map(({ id }) => [id, chance(id, seed)]));
  for (const list of kinds.values()) list.sort((first, second) => luck.get(first.id)! - luck.get(second.id)!);
  const lastAt = new Map<string, number>();
  const mixed: Product[] = [];
  while (mixed.length < products.length) {
    const place = mixed.length;
    const left = products.length - place;
    const gap = (kind: string) => place - (lastAt.get(kind) ?? -Infinity);
    let best = "";
    let bestScore = -Infinity;
    for (const [kind, list] of kinds) {
      if (list.length === 0) continue;
      // De lo que hay mucho sale más seguido, y si ya casi no cabe separado va primero: si no, al final quedaría todo junto.
      const crowded = list.length * (apart + 1) >= left;
      const score = gap(kind) <= apart ? gap(kind) - 100
        : crowded ? 10 + list.length / left
        : (list.length / left) ** 0.5 * chance(kind, seed + place * 7919);
      if (score > bestScore) { best = kind; bestScore = score; }
    }
    mixed.push(kinds.get(best)!.pop()!);
    lastAt.set(best, place);
  }
  return mixed;
}
