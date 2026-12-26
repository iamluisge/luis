import sharp from "sharp";
import { publicSite } from "@/lib/deliveries";

/** Solo en el servidor. Reconoce una foto de la tienda aunque WhatsApp la haya comprimido, comparándola en pequeño punto por punto. */

const size = 32;
/** Con la original, la misma foto difiere en menos de 1 y dos diseños de la misma mesa en más de 11. */
const sameLimit = 4;
const clearGap = 3;
const known = new Map<string, Uint8Array>();

const reduce = async (photo: ArrayBuffer) =>
  new Uint8Array(await sharp(Buffer.from(photo)).rotate().resize(size, size, { fit: "fill" }).flatten({ background: "#fff" }).toColourspace("srgb").raw().toBuffer());

/** Descarga una foto, la reduce y la recuerda mientras el servidor siga encendido. */
async function reduced(url: string) {
  const saved = known.get(url);
  if (saved) return saved;
  const response = await fetch(url, { headers: { Accept: "image/webp,image/*" }, signal: AbortSignal.timeout(8_000) });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const result = await reduce(await response.arrayBuffer());
  known.set(url, result);
  return result;
}
/** La copia pequeña que prepara la página: pesa poco, pero no es exacta. */
const smallCopy = (url: string) => `${publicSite()}/_next/image?${new URLSearchParams({ url, w: "64", q: "75" })}`;

const difference = (one: Uint8Array, other: Uint8Array) => one.length === other.length ? one.reduce((sum, value, index) => sum + Math.abs(value - other[index]), 0) / one.length : Infinity;

async function rank(sent: Uint8Array, urls: { index: number; url: string }[]) {
  const scores = await Promise.all(urls.map(async ({ index, url }) => ({ index, score: await reduced(url).then((photo) => difference(sent, photo), () => Infinity) })));
  return scores.sort((one, other) => one.score - other.score);
}

/** La posición de la foto de la tienda que es la misma, o -1 si ninguna lo es claramente. */
export async function samePhoto(photo: ArrayBuffer, urls: string[]) {
  const sent = await reduce(photo);
  // Las copias pequeñas dicen cuáles se parecen; las originales, si una es la misma.
  const nearest = (await rank(sent, urls.map((url, index) => ({ index, url: smallCopy(url) })))).slice(0, 4).filter(({ score }) => score < 15 || score === Infinity);
  const [best, next] = await rank(sent, nearest.map(({ index }) => ({ index, url: urls[index] })));
  return best && best.score < sameLimit && (!next || next.score === Infinity || next.score - best.score > clearGap) ? best.index : -1;
}
