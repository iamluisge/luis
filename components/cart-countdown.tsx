"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import type { Language, Translate } from "@/lib/i18n";
import { clockTime, reservedDays, reservedUntil } from "@/lib/orders";

const second = 1_000, minute = 60 * second, hour = 60 * minute, day = 24 * hour;
const ticks = Array.from({ length: 48 }, (_, index) => index * 7.5);

/** El reloj de una parte del tiempo: el aro se vacía según pasa. */
function Dial({ value, of, label }: { value: number; of: number; label: string }) {
  return (
    <span className="countdown-dial" style={{ "--left": value / of } as CSSProperties}>
      <svg viewBox="0 0 100 100">
        <g>{ticks.map((angle) => <line key={angle} x1="50" y1="3" x2="50" y2={angle % 30 === 0 ? 9 : 6.5} transform={`rotate(${angle} 50 50)`} />)}</g>
        <circle className="is-track" cx="50" cy="50" r="38" />
        <circle className="is-left" cx="50" cy="50" r="38" pathLength="100" />
        <circle className="is-tip" cx="50" cy="12" r="4" />
      </svg>
      <strong key={value}>{String(value).padStart(2, "0")}</strong>
      <small>{label}</small>
    </span>
  );
}

/** Cuánto le queda al cliente para confirmar lo que tiene en el carrito. Con un abono no se elimina. */
export default function CartCountdown({ since, paid, language, onEnd, t }: { since: string; paid: boolean; language: Language; /** Se acabó el tiempo: se mira otra vez lo que tiene. */ onEnd: () => void; t: Translate }) {
  const until = reservedUntil(since).getTime();
  const [now, setNow] = useState(() => Date.now());
  const ended = useRef(onEnd);
  ended.current = onEnd;
  const over = now >= until;

  useEffect(() => {
    if (paid) return;
    const timer = window.setInterval(() => setNow(Date.now()), second);
    return () => window.clearInterval(timer);
  }, [paid]);
  useEffect(() => { if (over && !paid) ended.current(); }, [over, paid]);

  if (paid) return <p className="cart-countdown is-safe">✓ {t("Tu reserva no vence: ya tienes un abono registrado.")}</p>;
  const left = Math.max(0, until - now);
  const days = Math.floor(left / day), hours = Math.floor(left % day / hour), minutes = Math.floor(left % hour / minute), seconds = Math.floor(left % minute / second);
  const date = `${new Intl.DateTimeFormat(language === "ht" ? "fr-HT" : language, { weekday: "long", day: "numeric", month: "long", timeZone: "America/Santo_Domingo" }).format(until)}, ${clockTime(new Date(until).toISOString())}`;
  return (
    <section className={`cart-countdown${left < day ? " is-last" : left < 3 * day ? " is-soon" : ""}`} role="timer" aria-label={t("Tiempo restante de tu reserva: {days} días, {hours} horas y {minutes} minutos.", { days, hours, minutes })}>
      <h3 aria-hidden="true">{t(over ? "Tu reserva venció" : left < day ? "Tu reserva está por vencer" : "Tiempo restante de tu reserva")}</h3>
      <div className="countdown-dials" aria-hidden="true">
        <Dial value={days} of={reservedDays} label={t(days === 1 ? "día" : "días")} />
        <Dial value={hours} of={24} label={t(hours === 1 ? "hora" : "horas")} />
        <Dial value={minutes} of={60} label={t("min")} />
        <Dial value={seconds} of={60} label={t("seg")} />
      </div>
      <p>{t("Estos artículos están reservados para ti hasta el {date}. Finaliza tu pedido antes de esa fecha; de lo contrario, se eliminará automáticamente.", { date })}</p>
    </section>
  );
}
