"use client";

import { memo, useEffect, useRef, useState, type ReactNode } from "react";

/** Una tarjeta que solo se vuelve a dibujar si cambia algo de lo que enseña ("uses"): así abrir una ventana o escribir no redibuja todo el catálogo. */
export const ShelfCard = memo(
  function ShelfCard({ draw }: { uses: readonly unknown[]; draw: () => ReactNode }) { return draw(); },
  (before, now) => before.uses.length === now.uses.length && before.uses.every((value, index) => Object.is(value, now.uses[index])),
);

/** Cuántas tarjetas salen de una vez; divisible entre 2, 3 y 4 para no dejar filas a medias. */
const batch = 24;

/** Pone las tarjetas por tandas, mucho antes de que el cliente llegue al final, para que sus fotos ya estén cuando baje. "view": lo que está mirando; si cambia, empieza otra vez desde arriba. */
export default function ProductShelf<Item>({ items, view, className, draw }: { items: Item[]; view: string; className: string; draw: (item: Item) => ReactNode }) {
  const end = useRef<HTMLDivElement>(null);
  const [shown, setShown] = useState({ view, count: batch });
  const count = shown.view === view ? shown.count : batch;
  const more = count < items.length;

  useEffect(() => {
    if (!more || !end.current) return;
    const watcher = new IntersectionObserver((entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) setShown({ view, count: count + batch });
    }, { rootMargin: "4000px 0px" });
    watcher.observe(end.current);
    return () => watcher.disconnect();
  }, [count, more, view]);

  return (
    <>
      <div className={className}>{items.slice(0, count).map(draw)}</div>
      {more && <div ref={end} aria-hidden="true" />}
    </>
  );
}
