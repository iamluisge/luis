"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import YearParty from "@/components/confetti";
import WinkyFireworks, { PartyConfetti } from "@/components/winky-fireworks";
import WinkyFigure from "@/components/winky-figure";
import WinkyName from "@/components/winky-name";
import WinkyRunner from "@/components/winky-runner";
import { arrivalMs, type Arrival } from "@/lib/winky-arrivals";

/** Con el cuadro ya puesto, si pasa este tiempo callada es que la voz no arrancó: los botones salen igual, para que nadie se quede encerrado. */
const silentMs = 6_000;
/** Ningún mensaje dura tanto: si llega aquí, el sonido se quedó trabado. */
const longestMs = 45_000;

/** Winky llega al centro de la pantalla, cada vez de una manera, y da su mensaje. Los botones van en "children" y, con "done", no salen hasta que termine de hablar. "patient": esperan siempre, porque antes no se puede contestar. */
export default function WinkyStage({ arrival, title, text, list, color, talking, done = true, patient = false, children }: { arrival: Arrival | null; title: string; text: string; list?: ReactNode; color?: string; talking: boolean; done?: boolean; patient?: boolean; children: ReactNode }) {
  /** El cuadro ya entró. */
  const [landed, setLanded] = useState(false);
  const [open, setOpen] = useState(false);
  const [stuck, setStuck] = useState(false);
  const held = landed && !done && !patient;
  useEffect(() => {
    if (!arrival) return;
    // El cuadro avisa cuando termina de entrar. Si el equipo no muestra animaciones no avisa, y se cuenta el tiempo.
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    const timer = window.setTimeout(() => setLanded(true), arrivalMs(arrival) + (still ? 0 : 9_000));
    return () => { window.clearTimeout(timer); setLanded(false); setOpen(false); setStuck(false); };
  }, [arrival]);
  useEffect(() => {
    if (!held) return;
    const timer = window.setTimeout(() => { setStuck(true); setOpen(true); }, longestMs);
    return () => window.clearTimeout(timer);
  }, [held]);
  useEffect(() => {
    if (!held || talking) return;
    const timer = window.setTimeout(() => setOpen(true), silentMs);
    return () => window.clearTimeout(timer);
  }, [held, talking]);
  if (!arrival) return null;
  return (
    <div className="winky-stage" style={{ "--run": `${arrivalMs(arrival)}ms`, ...(color && { "--look": color }) } as CSSProperties}>
      {arrival === "fiesta" && <WinkyFireworks />}
      <WinkyRunner arrival={arrival} />
      {arrival === "fiesta" && <PartyConfetti />}
      {arrival === "anonuevo" && <YearParty />}
      <section role="alertdialog" aria-modal="true" aria-labelledby="winky-stage-title" aria-describedby="winky-stage-text" onAnimationEnd={(event) => { if (event.target === event.currentTarget) setLanded(true); }}>
        <WinkyFigure talking={talking} />
        <div>
          <WinkyName />
          <h2 id="winky-stage-title">{title}</h2>
          <p id="winky-stage-text">{text}</p>
          {list}
          {(done || (open && (stuck || !talking))) && <div className="winky-stage-buttons">{children}</div>}
        </div>
      </section>
    </div>
  );
}
