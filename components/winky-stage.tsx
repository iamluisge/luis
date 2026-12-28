"use client";

import type { CSSProperties, ReactNode } from "react";
import WinkyFigure from "@/components/winky-figure";
import WinkyName from "@/components/winky-name";
import { arrivalMs, type Arrival } from "@/lib/winky-arrivals";

/** Winky llega al centro de la pantalla, cada vez de una manera, y da su mensaje. Los botones van en "children". */
export default function WinkyStage({ arrival, title, text, list, color, talking, children }: { arrival: Arrival | null; title: string; text: string; list?: ReactNode; color?: string; talking: boolean; children: ReactNode }) {
  if (!arrival) return null;
  return (
    <div className="winky-stage" style={{ "--run": `${arrivalMs(arrival)}ms`, ...(color && { "--look": color }) } as CSSProperties}>
      <i className={`winky-runner is-${arrival}`} aria-hidden="true" />
      <section role="alertdialog" aria-modal="true" aria-labelledby="winky-stage-title" aria-describedby="winky-stage-text">
        <WinkyFigure talking={talking} />
        <div>
          <WinkyName />
          <h2 id="winky-stage-title">{title}</h2>
          <p id="winky-stage-text">{text}</p>
          {list}
          <div className="winky-stage-buttons">{children}</div>
        </div>
      </section>
    </div>
  );
}
