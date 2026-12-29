"use client";

import { useEffect, useRef, useState, type CSSProperties, type PointerEvent } from "react";
import { Confetti } from "@/components/confetti";
import WinkyFigure from "@/components/winky-figure";
import { Firework } from "@/components/winky-fireworks";
import WinkyRunner from "@/components/winky-runner";
import { arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { arrivalMs, nextArrival, type Arrival } from "@/lib/winky-arrivals";

const steps = [["📨", "Recibido"], ["📦", "Preparando"], ["🚚", "En camino"], ["🏠", "Entregado"]] as const;

/** El pedido salió bien: Winky llega de una de sus maneras, y después sale la tarjeta. Se inclina con el dedo o el mouse, y donde la toquen revienta un fuego artificial. */
export default function OrderSent({ order, total, arrives, inReview, language, onClose, onOrders, t }: { order: number; total: string; /** El día aproximado de entrega. */ arrives: string; inReview: boolean; language: Language; onClose: () => void; onOrders: () => void; t: Translate }) {
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [sparks, setSparks] = useState<{ id: number; x: number; y: number }[]>([]);
  const { talking, say, hush, audible } = useWinkyVoice(true);
  const card = useRef<HTMLElement>(null);
  const main = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    let active = true;
    const coming = nextArrival();
    arriveAndTalk({ arrival: coming, voice: () => fetchVoice({ cart: "sent", language }), active: () => active, audible, say, show: () => setArrival(coming) })
      .catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    return () => { active = false; hush(); };
  }, [audible, hush, language, say]);
  useEffect(() => { if (arrival) main.current?.focus({ preventScroll: true }); }, [arrival]);

  function tilt(event: PointerEvent) {
    const box = card.current!.getBoundingClientRect();
    const x = (event.clientX - box.left) / box.width;
    const y = (event.clientY - box.top) / box.height;
    const { style } = card.current!;
    style.setProperty("--x", String(Math.min(1, Math.max(0, x))));
    style.setProperty("--y", String(Math.min(1, Math.max(0, y))));
    style.rotate = `${0.5 - y} ${x - 0.5} 0 ${Math.min(8, Math.hypot(x - 0.5, y - 0.5) * 12)}deg`;
  }

  if (!arrival) return null;
  return (
    <div className="winky-stage order-sent" style={{ "--run": `${arrivalMs(arrival)}ms` } as CSSProperties} onPointerMove={tilt}
      onPointerDown={(event) => { if (!(event.target as HTMLElement).closest("button")) setSparks((current) => [...current.slice(-5), { id: (current.at(-1)?.id ?? 0) + 1, x: event.clientX, y: event.clientY }]); }}>
      <WinkyRunner arrival={arrival} />
      <Confetti pops={[arrivalMs(arrival) * .6, arrivalMs(arrival)]} pourMs={arrivalMs(arrival) + 11_000} />
      <section ref={card} role="alertdialog" aria-modal="true" aria-labelledby="order-sent-title" aria-describedby="order-sent-text">
        <div className="order-sent-core">
          <svg className="order-sent-check" viewBox="0 0 120 120" aria-hidden="true"><circle cx="60" cy="60" r="52" /><circle cx="60" cy="60" r="52" /><path d="M37 62l16 16 31-34" /></svg>
          <WinkyFigure talking={talking} />
        </div>
        <small>{t("Transmisión completada")}</small>
        <h2 id="order-sent-title">{t("¡Pedido enviado con éxito!")}</h2>
        <p id="order-sent-text">{t("Ya está en manos de nuestro equipo. ¡Gracias por comprar en Winkel!")}</p>
        <dl>
          <div><dt>{t("Pedido")}</dt><dd>#{order}</dd></div>
          <div><dt>{t("Total")}</dt><dd>{total}</dd></div>
          {arrives && <div><dt>{t("Entrega aproximada")}</dt><dd>{arrives}</dd></div>}
        </dl>
        <ol>{steps.map(([icon, name], index) => <li key={name} className={index === 0 ? "is-on" : undefined}><span aria-hidden="true">{icon}</span>{t(name)}</li>)}</ol>
        {inReview && <p className="order-sent-note">{t("Tu pago está en revisión. Puedes ver el estado en Mi cuenta.")}</p>}
        <div className="winky-stage-buttons">
          <button ref={main} className="is-main" type="button" onClick={onOrders}>{t("Ver mi pedido")}</button>
          <button type="button" onClick={onClose}>{t("Seguir comprando")}</button>
        </div>
      </section>
      {sparks.map(({ id, x, y }) => <Firework key={id} x={`${x}px`} y={`${y}px`} hue={id * 77 % 360} />)}
    </div>
  );
}
