import { printGap, sameImage } from "@/lib/photo-print";

/** Lo que se pudo leer en un recibo. Lo que no se ve claro va vacío. */
export type SeenReceipt = { number: string; total: number | null; date: string; time: string };
export type Paper = { print: string | null; hash: string | null; seen: SeenReceipt | null; amount: number };

/** «REF-00123», «00123» y «123» son el mismo número, como en voucher_reference_key. */
const key = (text: string | undefined) => (text ?? "").toUpperCase().replace(/[^A-Z0-9]/g, "").replace(/^[A-Z0]*(?=[0-9]*[1-9])/, "");
const differ = (one: string, other: string) => Boolean(one && other && one !== other);

/** Si dos fotos son del mismo papel: el mismo archivo, la misma imagen comprimida, o el mismo recibo fotografiado otra vez. */
export function sameReceipt(one: Paper, other: Paper) {
  if (one.hash && one.hash === other.hash) return true;
  const [a, b] = [one.seen, other.seen];
  const [number, otherNumber] = [key(a?.number), key(b?.number)];
  // Dos papeles del mismo banco o negocio se parecen mucho: basta un dato distinto para que no sean el mismo.
  if (Math.abs((a?.total ?? one.amount) - (b?.total ?? other.amount)) > .01 || differ(a?.date ?? "", b?.date ?? "") || differ(a?.time ?? "", b?.time ?? "")) return false;
  if (number.length >= 4 && number === otherNumber) return true;
  if (differ(number, otherNumber)) return false;
  const sameDay = Boolean(a?.date && a.date === b?.date);
  if (sameDay && a!.time && a!.time === b!.time) return true;
  return Boolean(one.print && other.print) && sameImage(one.print!, other.print!) && (sameDay || printGap(one.print!, other.print!).mean < 1);
}
