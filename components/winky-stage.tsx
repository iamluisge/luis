"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import YearParty from "@/components/confetti";
import WinkyFireworks, { PartyConfetti } from "@/components/winky-fireworks";
import WinkyFigure from "@/components/winky-figure";
import WinkyName from "@/components/winky-name";
import WinkyRunner from "@/components/winky-runner";
import { arrivalMs, type Arrival } from "@/lib/winky-arrivals";

/** Si la voz se queda trabada, a los tantos de estar callada los botones salen igual: nadie se queda encerrado. */
const stuckMs = 20_000;

/** Winky llega al centro de la pantalla, cada vez de una manera, y da su mensaje. Los botones van en "children" y, con "done", esperan a que termine de hablar. */
export default function WinkyStage({ arrival, title, text, list, color, talking, done = true, children }: { arrival: Arrival | null; title: string; text: string; list?: ReactNode; color?: string; talking: boolean; done?: boolean; children: ReactNode }) {
  const [stuck, setStuck] = useState(false);
  const waiting = Boolean(arrival) && !done && !talking;
  useEffect(() => {
    if (!waiting) return;
    const timer = window.setTimeout(() => setStuck(true), stuckMs);
    return () => window.clearTimeout(timer);
  }, [waiting]);
  if (!arrival) return null;
  return (
    <div className="winky-stage" style={{ "--run": `${arrivalMs(arrival)}ms`, ...(color && { "--look": color }) } as CSSProperties}>
      {arrival === "fiesta" && <WinkyFireworks />}
      <WinkyRunner arrival={arrival} />
      {arrival === "fiesta" && <PartyConfetti />}
      {arrival === "anonuevo" && <YearParty />}
      <section role="alertdialog" aria-modal="true" aria-labelledby="winky-stage-title" aria-describedby="winky-stage-text">
        <WinkyFigure talking={talking} />
        <div>
          <WinkyName />
          <h2 id="winky-stage-title">{title}</h2>
          <p id="winky-stage-text">{text}</p>
          {list}
          {(done || stuck) && <div className="winky-stage-buttons">{children}</div>}
        </div>
      </section>
    </div>
  );
}
