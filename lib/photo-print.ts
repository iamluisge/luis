import sharp from "sharp";

/** Solo en el servidor. La huella de una foto: ella misma en 16 × 16 puntos. La misma imagen da casi la misma huella aunque se haya comprimido o achicado. */
const size = 16;

export const photoPrint = async (photo: ArrayBuffer | Buffer) =>
  (await sharp(photo instanceof ArrayBuffer ? Buffer.from(photo) : photo).rotate().flatten({ background: "#fff" }).toColourspace("srgb").resize(size, size, { fit: "fill" }).removeAlpha().raw().toBuffer()).toString("base64");

/** Cuánto se diferencian dos huellas: en promedio, y en el punto que más cambia. */
export function printGap(one: string, other: string) {
  const [a, b] = [Buffer.from(one, "base64"), Buffer.from(other, "base64")];
  if (a.length !== b.length || a.length === 0) return { mean: Infinity, most: Infinity };
  let sum = 0;
  let most = 0;
  for (let index = 0; index < a.length; index += 1) {
    const gap = Math.abs(a[index] - b[index]);
    sum += gap;
    if (gap > most) most = gap;
  }
  return { mean: sum / a.length, most };
}

/** La misma imagen. Con las 1,215 fotos de la tienda: comprimida difiere hasta 2.7 y 25; las de dos productos distintos, 5.9 y 45 o más. */
export function sameImage(one: string, other: string) {
  const { mean, most } = printGap(one, other);
  return mean < 4 && most < 27;
}

/** Hace varias cosas a la vez, sin pasar de "several", y no empieza otras después de "until". */
export async function eachOf<Item>(items: Item[], several: number, until: number, run: (item: Item) => Promise<void>) {
  let next = 0;
  await Promise.all(Array.from({ length: several }, async () => {
    while (next < items.length && Date.now() < until) await run(items[next++]);
  }));
}
