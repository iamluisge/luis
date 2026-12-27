"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Translate } from "@/lib/i18n";
import { barSections, type StoreSection } from "@/lib/store-sections";

const Next = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 5 7 7-7 7" /></svg>;
const Previous = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m15 5-7 7 7 7" /></svg>;
export const Diagonal = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 18 18 6M8 6h10v10" /></svg>;

/** Pasa solo de uno a otro. Se detiene mientras lo miran, y si el cliente pidió menos movimiento. */
function useTurns(count: number, seconds: number) {
  const [turn, setTurn] = useState(0);
  const [paused, setPaused] = useState(false);
  useEffect(() => {
    if (paused || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const timer = window.setTimeout(() => setTurn((current) => (current + 1) % count), seconds * 1000);
    return () => window.clearTimeout(timer);
  }, [turn, paused, count, seconds]);
  const hold = {
    onPointerEnter: () => setPaused(true),
    onPointerLeave: () => setPaused(false),
    onFocus: () => setPaused(true),
    onBlur: () => setPaused(false),
  };
  return { turn, move: (step: number) => setTurn((current) => (current + step + count) % count), go: setTurn, hold };
}

/** La línea negra de arriba. */
export function PromoBar({ texts, t }: { texts: string[]; t: Translate }) {
  const { turn, move, hold } = useTurns(texts.length, 6);
  return (
    <section className="promo-bar" aria-label={t("Promociones")} {...hold}>
      <button type="button" aria-label={t("Anterior")} onClick={() => move(-1)}><Previous /></button>
      <p key={turn}>
        <svg viewBox="0 0 32 24" aria-hidden="true"><path d="M8 5h12v12h-6M20 9h5l4 4v4h-2M8 17H6v-4M2 5h4M1 9h6M3 13h3" /><circle cx="11" cy="18" r="2.500" /><circle cx="24" cy="18" r="2.500" /></svg>
        {texts[turn]}
      </p>
      <button type="button" aria-label={t("Siguiente")} onClick={() => move(1)}><Next /></button>
    </section>
  );
}

type BannerProps = { photos: string[]; promotion: string; onExplore: () => void; onPhoto: () => void; t: Translate };

export function HomeBanner({ photos, promotion, onExplore, onPhoto, t }: BannerProps) {
  const slides: { name: string; title: ReactNode; text?: string; button: string; onClick: () => void; art: ReactNode }[] = [
    {
      name: "is-main", title: <>{t("Tu estilo,")} <em>{t("tu espacio.")}</em></>, button: t("Explorar tienda"), onClick: onExplore,
      art: <Image src="/banner-inicio.webp" alt="" fill priority quality={90} sizes="(max-width: 760px) 1100px, 100vw" />,
    },
    {
      name: "is-promo", title: <>{t("Compra más,")} <em>{t("paga menos.")}</em></>, text: promotion, button: t("Explorar tienda"), onClick: onExplore,
      art: <Image src="/banner-winkel.webp" alt="" width={1600} height={533} quality={90} sizes="(max-width: 760px) 700px, 70vw" />,
    },
    {
      name: "is-photo", title: <>{t("¿Lo viste?")} <em>{t("Encuéntralo.")}</em></>, text: t("Sube una foto y te mostramos lo más parecido."), button: t("Buscar con una foto"), onClick: onPhoto,
      art: <div className="banner-cards">{photos.slice(0, 3).map((photo) => <Image key={photo} src={photo} alt="" width={260} height={325} />)}</div>,
    },
  ];
  const { turn, move, go, hold } = useTurns(slides.length, 8);
  const touchX = useRef<number | null>(null);
  return (
    <section
      className="home-banner"
      aria-roledescription={t("carrusel")}
      aria-label={t("Novedades de Winkel")}
      onTouchStart={(event) => { touchX.current = event.touches[0].clientX; }}
      onTouchEnd={(event) => {
        const moved = event.changedTouches[0].clientX - (touchX.current ?? event.changedTouches[0].clientX);
        touchX.current = null;
        if (Math.abs(moved) > 45) move(moved < 0 ? 1 : -1);
      }}
      {...hold}
    >
      {slides.map((slide, index) => (
        <div key={slide.name} className={`banner-slide ${slide.name}${index === turn ? " is-shown" : ""}`} inert={index !== turn}>
          <div className="banner-art">{slide.art}</div>
          <div className="banner-copy">
            <h2>{slide.title}</h2>
            {slide.text && <p>{slide.text}</p>}
            <button type="button" onClick={slide.onClick}>{slide.button} <Diagonal /></button>
          </div>
        </div>
      ))}
      <button className="banner-next" type="button" aria-label={t("Siguiente")} onClick={() => move(1)}><Next /></button>
      <div className="banner-dots">
        {slides.map((slide, index) => <button key={slide.name} type="button" aria-label={t("Ver anuncio {number}", { number: index + 1 })} aria-current={index === turn} onClick={() => go(index)}><i /></button>)}
      </div>
    </section>
  );
}

const tiles: [name: string, photo: string][] = [
  ["Hogar", "hogar"], ["Cocina", "cocina"], ["Moda", "moda"], ["Electrónica", "electronica"], ["Juguetes", "juguetes"], ["Belleza", "belleza"],
];

export function CategoryTiles({ onChoose, t }: { onChoose: (section: StoreSection) => void; t: Translate }) {
  const listRef = useRef<HTMLUListElement>(null);
  const slide = (step: number) => listRef.current?.scrollBy({ left: step * listRef.current.clientWidth * .7, behavior: "smooth" });
  return (
    <section className="home-section" aria-labelledby="tiles-title">
      <header>
        <h2 id="tiles-title">{t("Explora por categoría")}</h2>
        <div className="tiles-arrows">
          <button type="button" aria-label={t("Anterior")} onClick={() => slide(-1)}><Previous /></button>
          <button type="button" aria-label={t("Siguiente")} onClick={() => slide(1)}><Next /></button>
        </div>
      </header>
      <ul className="category-tiles" ref={listRef}>
        {tiles.map(([name, photo]) => (
          <li key={name}>
            <button type="button" onClick={() => onChoose(barSections.find((section) => section.name === name)!)}>
              <span>{t(name)}</span>
              <Image src={`/categorias/${photo}.webp`} alt="" width={384} height={320} />
            </button>
          </li>
        ))}
      </ul>
    </section>
  );
}
