"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Translate } from "@/lib/i18n";
import { homeTiles, type StoreSection } from "@/lib/store-sections";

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

/** La línea negra de arriba: el mensaje completo pasa sin parar de un lado al otro. */
export function PromoBar({ texts }: { texts: string[] }) {
  return (
    <section className="promo-ticker" aria-label={`${texts.join(". ")}.`}>
      <div className="promo-ticker-track" aria-hidden="true">
        {/* Dos mitades iguales: al terminar la primera, el movimiento vuelve a empezar sin saltos. */}
        {[0, 1].map((half) => (
          <div className="promo-ticker-half" key={half}>
            {[0, 1, 2].flatMap((round) => texts.map((text, index) => <span key={`${round}-${index}`}>{text}</span>))}
          </div>
        ))}
      </div>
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

export function CategoryTiles({ onChoose, t }: { onChoose: (section: StoreSection) => void; t: Translate }) {
  const listRef = useRef<HTMLUListElement>(null);
  /** Por dónde va, de 0 a 100, y qué parte del total se ve a la vez. */
  const [at, setAt] = useState(0);
  const [seen, setSeen] = useState(1);
  const measure = () => {
    const list = listRef.current;
    if (!list) return;
    const rest = list.scrollWidth - list.clientWidth;
    setSeen(rest < 8 ? 1 : list.clientWidth / list.scrollWidth);
    setAt(rest < 8 ? 0 : Math.round(list.scrollLeft / rest * 100));
  };
  useEffect(() => {
    measure();
    window.addEventListener("resize", measure);
    return () => window.removeEventListener("resize", measure);
  }, []);
  function move(value: number) {
    const list = listRef.current!;
    list.scrollLeft = (list.scrollWidth - list.clientWidth) * value / 100;
  }
  const slide = (step: number) => listRef.current?.scrollBy({ left: step * listRef.current.clientWidth * .7, behavior: "smooth" });
  // Una joya por categoría: brillan las que se están viendo.
  const shown = Math.max(1, Math.round(seen * homeTiles.length));
  const first = Math.round(at / 100 * (homeTiles.length - shown));
  // La última palabra va en cursiva y en rojo, en cualquier idioma.
  const words = t("Explora por categoría").split(" ");
  return (
    <section className="home-section" aria-labelledby="tiles-title">
      <header>
        <h2 id="tiles-title">{words.slice(0, -1).join(" ")} <em>{words.at(-1)}.</em></h2>
      </header>
      <div className={`cards-row${seen < 1 ? "" : " is-all"}`}>
      <button className="cards-arrow" type="button" aria-label={t("Anterior")} disabled={at === 0} onClick={() => slide(-1)}><Previous /></button>
      <ul className="category-cards" ref={listRef} onScroll={measure}>
        {homeTiles.map(({ section, photo }) => (
          <li key={section.name}>
            <button type="button" onClick={() => onChoose(section)}>
              <span className="card-photo"><Image src={`/tarjetas-menu/${photo}.webp`} alt="" fill sizes="(max-width: 760px) 40vw, 15vw" loading="lazy" /></span>
              <span className="card-name">{t(section.name)}</span>
            </button>
          </li>
        ))}
      </ul>
      <button className="cards-arrow" type="button" aria-label={t("Siguiente")} disabled={at === 100} onClick={() => slide(1)}><Next /></button>
      </div>
      {seen < 1 && (
        <div className="cards-gems">
          <input type="range" min={0} max={100} value={at} aria-label={t("Ver más categorías")} onChange={(event) => move(Number(event.target.value))} />
          <span aria-hidden="true">{homeTiles.map(({ section }, n) => <i key={section.name} className={n >= first && n < first + shown ? "is-seen" : undefined} />)}</span>
        </div>
      )}
    </section>
  );
}
