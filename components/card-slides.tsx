"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";

const firstMs = 450;
const everyMs = 1300;

/** En la computadora, mientras el mouse está encima de la foto van pasando los demás colores o diseños; al quitarlo vuelve la de siempre. Con el dedo no hace nada. Lo que se está viendo queda en `data-shown`, para que al hacer clic se abra ese. */
export default function CardSlides({ slides }: { slides: { name: string; label: string; url: string }[] }) {
  const ref = useRef<HTMLDivElement>(null);
  const [over, setOver] = useState(false);
  // El 0 es la foto de la tarjeta: solo pasan las que vienen después.
  const [step, setStep] = useState(0);
  const [loaded, setLoaded] = useState<ReadonlySet<string>>(new Set());

  useEffect(() => {
    const photo = ref.current?.parentElement;
    if (!photo || !window.matchMedia("(hover: hover) and (prefers-reduced-motion: no-preference)").matches) return;
    const enter = (event: PointerEvent) => { if (event.pointerType === "mouse") setOver(true); };
    const leave = () => { setOver(false); setStep(0); };
    photo.addEventListener("pointerenter", enter);
    photo.addEventListener("pointerleave", leave);
    return () => { photo.removeEventListener("pointerenter", enter); photo.removeEventListener("pointerleave", leave); };
  }, []);

  const next = (step + 1) % slides.length;
  // Espera a que la foto que sigue haya bajado, para no enseñar un hueco.
  const ready = next === 0 || loaded.has(slides[next].url);
  useEffect(() => {
    if (!over || !ready) return;
    const timer = window.setTimeout(() => setStep(next), step === 0 ? firstMs : everyMs);
    return () => window.clearTimeout(timer);
  }, [over, ready, next, step]);

  const shown = over ? slides[step] : undefined;
  return (
    <div className="card-slides" ref={ref} aria-hidden="true" data-shown={step > 0 ? shown?.name : undefined}>
      {over && slides.map(({ name, url }, index) => index > 0 && (index <= next || loaded.has(url)) && (
        <Image key={name} className={index === step ? "is-shown" : ""} src={url} alt="" fill sizes="25vw" loading="eager" onLoad={() => setLoaded((current) => new Set(current).add(url))} onError={() => setLoaded((current) => new Set(current).add(url))} />
      ))}
      {shown && <span>{shown.label} <small>{step + 1}/{slides.length}</small></span>}
    </div>
  );
}
