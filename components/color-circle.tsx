"use client";

import { useEffect, useState } from "react";
import { colorSamples } from "@/lib/colors";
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

/** "Multicolor" y "Transparente" no son un solo color: se muestran con su dibujo. */
export const isSingleColor = (name: string) => !colorSamples[name] || colorSamples[name].startsWith("#");

/**
 * Circulito con el color real del producto: el ya guardado (`swatch`) o el que se lee
 * de la foto. Mientras no haya ninguno, la muestra del color escrito.
 */
export default function ColorCircle({ name, photo, swatch }: { name: string; photo?: Blob | string; swatch?: string }) {
  const sample = colorSamples[name];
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
  const background = swatch ?? (source && found?.source === source ? found.color : sample);
  return <span className="color-sample" style={{ background }} aria-hidden="true" />;
}
