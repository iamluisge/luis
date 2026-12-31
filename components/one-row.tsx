"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/** Cuántos cupieron en la última tarjeta medida: las demás empiezan por ahí y no se ven moverse. */
let lastFit = 5;

/** Circulitos en una sola fila. Si no caben todos, "children" deja el último lugar para el «+» con los que faltan. */
export default function OneRow({ label, count, children }: { label: string; /** Cuántos hay. */ count: number; /** Recibe cuántos se enseñan. */ children: (shown: number) => ReactNode }) {
  const rowRef = useRef<HTMLDivElement>(null);
  const [fit, setFit] = useState(lastFit);
  useEffect(() => {
    const row = rowRef.current;
    if (!row) return;
    const observer = new ResizeObserver(() => {
      const size = (row.firstElementChild as HTMLElement | null)?.offsetWidth;
      if (!size || !row.clientWidth) return;
      const gap = parseFloat(getComputedStyle(row).columnGap) || 0;
      lastFit = Math.max(2, Math.floor((row.clientWidth + gap) / (size + gap)));
      setFit(lastFit);
    });
    observer.observe(row);
    return () => observer.disconnect();
  }, []);
  return <div ref={rowRef} className="card-options" role="group" aria-label={label}>{children(count <= fit ? count : fit - 1)}</div>;
}
