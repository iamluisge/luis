"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import { baseColor, colorSamples, isPrint } from "@/lib/colors";
import { productColor } from "@/lib/photo";

const readings = new Map<string, Promise<string>>();

async function readFromUrl(url: string, sample?: string) {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return productColor(await response.blob(), sample);
}

/** Cada foto se analiza una sola vez por visita. */
function readColor(photo: Blob | string, sample?: string) {
  if (typeof photo !== "string") return productColor(photo, sample);
  const reading = readings.get(photo) ?? readFromUrl(photo, sample);
  readings.set(photo, reading);
  return reading;
}

/** "Multicolor" y "Transparente" no son un solo color: se muestran con su dibujo. Un estampado, con su tela. */
export const isSingleColor = (name: string) => !isPrint(name) && (!colorSamples[name] || colorSamples[name].startsWith("#"));

/** La tela de cerca: en un círculo del color de fondo no se vería si tiene bolitas o rayas. */
function PrintCircle({ photo, sample }: { photo: Blob | string; sample?: string }) {
  const [local, setLocal] = useState("");
  useEffect(() => {
    if (typeof photo === "string") return;
    const created = URL.createObjectURL(photo);
    setLocal(created);
    return () => URL.revokeObjectURL(created);
  }, [photo]);
  const url = typeof photo === "string" ? photo : local;
  return <span className="color-sample is-print" style={{ background: sample }} aria-hidden="true">{url && <Image src={url} alt="" width={128} height={128} unoptimized={typeof photo !== "string"} />}</span>;
}

/**
 * Circulito con el color real del producto: el ya guardado (`swatch`) o el que se lee
 * de la foto. Mientras no haya ninguno, la muestra del color escrito.
 */
export default function ColorCircle({ name, photo, swatch }: { name: string; photo?: Blob | string; swatch?: string }) {
  const sample = colorSamples[baseColor(name) ?? name];
  const source = isSingleColor(name) && !swatch ? photo : undefined;
  const [found, setFound] = useState<{ source: Blob | string; color: string } | null>(null);
  useEffect(() => {
    if (!source) return;
    let active = true;
    readColor(source, sample).then(
      (color) => { if (active) setFound({ source, color }); },
      (error: unknown) => console.warn("No se pudo leer el color de la foto.", error),
    );
    return () => { active = false; };
  }, [source, sample]);
  if (photo && isPrint(name)) return <PrintCircle photo={photo} sample={sample} />;
  const background = swatch ?? (source && found?.source === source ? found.color : sample);
  return <span className="color-sample" style={{ background }} aria-hidden="true" />;
}
