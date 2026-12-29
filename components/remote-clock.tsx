"use client";

import { useEffect, useState } from "react";
import { hoursText } from "@/lib/attendance";

/** Lo que lleva hoy quien trabaja remoto y su meta del día, en segundos. "at": en qué momento del reloj de esta página se supo. */
export type RemoteToday = { seconds: number; needed: number; at: number };

const two = (value: number) => String(value).padStart(2, "0");
const timer = (seconds: number) => `${Math.floor(seconds / 3600)}:${two(Math.floor(seconds / 60) % 60)}:${two(seconds % 60)}`;

/** El reloj de quien trabaja remoto, en lugar de marcar la asistencia: lo trabajado hoy y lo que falta para su meta. */
export default function RemoteClock({ today, small }: { today: RemoteToday; small: boolean }) {
  const [now, setNow] = useState(today.at);
  useEffect(() => {
    const tick = window.setInterval(() => setNow(performance.now()), 1000);
    return () => window.clearInterval(tick);
  }, []);
  const worked = Math.floor(today.seconds + Math.max(0, now - today.at) / 1000);
  const missing = Math.max(0, Math.ceil((today.needed - worked) / 60));
  const share = today.needed > 0 ? Math.min(1, worked / today.needed) : 1;
  const rest = today.needed === 0 ? "Hoy no es obligatorio: cuenta como horas extra" : missing === 0 ? "¡Cumpliste tu meta de hoy!" : null;

  return (
    <section className={`remote-clock${small ? " is-small" : ""}${missing === 0 ? " is-done" : ""}`} aria-label="Tu tiempo de hoy">
      <div className="remote-dial">
        <svg viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="90" /><circle className="remote-dial-fill" cx="100" cy="100" r="90" pathLength={100} strokeDasharray={`${share * 100} 100`} /></svg>
        <div role="timer"><small>Has trabajado hoy</small><strong>{timer(worked)}</strong></div>
      </div>
      <div className="remote-facts">
        {rest ? <p><b>{rest}</b></p> : <p><span>Te falta</span><b>{hoursText(missing)}</b></p>}
        {today.needed > 0 && <p><span>Tu meta de hoy</span><b>{hoursText(Math.round(today.needed / 60))}</b></p>}
        {!small && <small>Solo cuenta mientras trabajas en el sistema. Con 5 minutos sin actividad, Winky te pregunta; si no contestas en 1 minuto, ese tiempo se pierde.</small>}
      </div>
    </section>
  );
}
