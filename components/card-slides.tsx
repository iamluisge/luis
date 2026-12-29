"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const everyMs = 1300;

/** En la computadora, apenas el mouse llega a la foto sale otro color, y mientras siga encima van pasando los demás colores o diseños; al quitarlo vuelve la de siempre. Con el dedo no hace nada. Lo que se está viendo queda en `data-shown`, para que al hacer clic se abra ese. */
export default function CardSlides({ slides }: { slides: { name: string; label: string; url: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  /** La tarjeta ya está en pantalla: se baja la segunda foto antes de que llegue el mouse, para que salga al instante. */
  const [near, setNear] = useState(false);
  const startedRef = useRef(false);
  // El 0 es la foto de la tarjeta: solo pasan las que vienen después.
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const photo = ref.current?.parentElement;
    if (!photo || !window.matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    const enter = (event: PointerEvent) => { 
      if (event.pointerType !== "mouse") return;
      setOver(true);
      // Ya estaba lista: cambia en ese mismo momento.
      if (secondReady.current) { startedRef.current = true; setStep(1); }
    };
    const leave = () => { startedRef.current = false; setOver(false); setStep(0); };
    const watcher = new IntersectionObserver((entries) => {
      if (!entries.some(({ isIntersecting }) => isIntersecting)) return;
      setNear(true);
      watcher.disconnect();
    });
    watcher.observe(photo);
    photo.addEventListener("pointerenter", enter);
    photo.addEventListener("pointerleave", leave);
    return () => { watcher.disconnect(); photo.removeEventListener("pointerenter", enter); photo.removeEventListener("pointerleave", leave); };
  }, []);

  const secondReady = useRef(false);
  secondReady.current = loaded.has(slides[1].url);
  const next = (step + 1) % slides.length;
  // Espera a que la foto que sigue haya bajado, para no enseñar un hueco.
  const ready = next === 0 || loaded.has(slides[next].url);
  useEffect(() => {
    if (!over || !ready) return;
    const timer = window.setTimeout(() => { startedRef.current = true; setStep(next); }, startedRef.current ? everyMs : 0);
    return () => window.clearTimeout(timer);
  }, [over, ready, next, step]);

  const shown = over ? slides[step] : undefined;
  return (
    <div className="card-slides" ref={ref} aria-hidden="true" data-shown={step > 0 ? shown?.name : undefined}>
      {slides.map(({ name, url }, index) => index > 0 && (loaded.has(url) || (over ? index <= next : near && index === 1)) && (
        <Image key={name} className={over && index === step ? "is-shown" : ""} src={url} alt="" fill sizes="25vw" loading="eager" onLoad={() => setLoaded((current) => new Set(current).add(url))} onError={() => setLoaded((current) => new Set(current).add(url))} />
      ))}
      {shown && <span>{shown.label} <small>{step + 1}/{slides.length}</small></span>}
    </div>
  );
}
