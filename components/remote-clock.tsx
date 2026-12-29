"use client";

import { useEffect, useState } from "react";
import { hoursText } from "@/lib/attendance";

/** Lo que lleva hoy quien trabaja remoto y su meta del día, en segundos. "debt": lo que debe de otros días de la quincena. "at": en qué momento del reloj de esta página se supo. */
export type RemoteToday = { seconds: number; needed: number; debt?: number; at: number };

const two = (value: number) => String(value).padStart(2, "0");
const timer = (seconds: number) => `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;

/** El reloj de quien trabaja remoto, en lugar de marcar la asistencia: lo trabajado hoy y lo que falta para su meta. */
export default function RemoteClock({ today, size }: { today: RemoteToday; /** "menu": dentro de «Mi usuario». "small": la franja que acompaña las demás pantallas. */ size: "full" | "menu" | "small" }) {
  const [now, setNow] = useState(today.at);
  useEffect(() => {
    setNow(performance.now());
    const tick = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const debt = today.debt ?? 0;
  // No hay horas extras: con la meta cumplida y sin deber nada, el reloj se detiene.
  const worked = Math.min(today.needed + debt, Math.floor(today.seconds + Math.max(0, now - today.at) / 1000));
  const missing = Math.max(0, Math.ceil((today.needed - worked) / 60));
  const share = today.needed > 0 ? Math.min(1, worked / today.needed) : 1;
  const owed = Math.max(0, Math.ceil((debt - Math.max(0, worked - today.needed)) / 60));
  const rest = today.needed === 0 ? "Hoy no tienes que trabajar" : missing === 0 ? "¡Cumpliste tu meta de hoy!" : null;

  return (
    <section className={`remote-clock${size === "full" ? "" : ` is-${size}`}${missing === 0 ? " is-done" : ""}`} aria-label="Tu tiempo de hoy">
      <div className="remote-dial">
        <svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="90" /><circle className="remote-dial-fill" cx="100" cy="100" r="90" pathLength={100} strokeDasharray={`${share * 100} 100`} /></svg>
        <div role="timer"><small>Has trabajado hoy</small><strong>{timer(worked)}</strong></div>
      </div>
      <div className="remote-facts">
        {rest ? <p><b>{rest}</b></p> : <p><span>Te falta</span><b>{hoursText(missing)}</b></p>}
        {today.needed > 0 && <p><span>Tu meta de hoy</span><b>{hoursText(Math.round(today.needed / 60))}</b></p>}
        {owed > 0 && <p><span>Debes de días anteriores</span><b>{hoursText(owed)}</b></p>}
        {size === "full" && owed > 0 && <small>{missing === 0 ? "Lo que trabajes ahora repone lo que debes." : "Cuando cumplas tu meta de hoy, puedes seguir trabajando para reponerlo."}</small>}
        {size === "full" && <small>Solo cuenta mientras trabajas en el sistema. Con 5 minutos sin actividad, Winky te pregunta; si no contestas en 1 minuto, ese tiempo se pierde.</small>}
      </div>
    </section>
  );
}
