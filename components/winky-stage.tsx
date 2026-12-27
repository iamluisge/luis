"use client";

import { useEffect, useState, type CSSProperties, type ReactNode } from "react";
import WinkyFigure from "@/components/winky-figure";
import WinkyName from "@/components/winky-name";

/** Lo que tarda en llegar al centro. */
export const arrivalMs = 2200;
/** Las maneras de llegar; cada una tiene su dibujo y su movimiento en globals.css. */
const arrivals = ["corre", "salta", "gira", "paracaidas", "moto", "carro", "pony", "caballo"] as const;
type Arrival = typeof arrivals[number];
const bagKey = "winkel-winky-llegadas";

/** Sale de todas las maneras antes de repetir una. */
function nextArrival(): Arrival {
  const saved = (window.localStorage.getItem(bagKey) ?? "").split(",");
  const left = arrivals.filter((arrival) => saved.includes(arrival));
  const last = saved.find((item) => item.startsWith("="))?.slice(1);
  const bag = left.length > 0 ? left : arrivals.filter((arrival) => arrival !== last);
  const chosen = bag[Math.floor(Math.random() * bag.length)];
  window.localStorage.setItem(bagKey, [...bag.filter((arrival) => arrival !== chosen), `=${chosen}`].join(","));
  return chosen;
}

/** Winky llega al centro de la pantalla, cada vez de una manera, y da su mensaje. Los botones van en "children". */
export default function WinkyStage({ title, text, list, color, talking, children }: { title: string; text: string; list?: ReactNode; color?: string; talking: boolean; children: ReactNode }) {
  const [arrival, setArrival] = useState<Arrival | null>(null);
  useEffect(() => setArrival(nextArrival()), []);
  if (!arrival) return null;
  return (
    <div className="winky-stage" style={{ "--run": `${arrivalMs}ms`, ...(color && { "--look": color }) } as CSSProperties}>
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
