"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import WinkyFireworks from "@/components/winky-fireworks";
import WinkyRunner from "@/components/winky-runner";
import { arrive, arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language } from "@/lib/i18n";
import { arrivalMs } from "@/lib/winky-arrivals";
import { emptyCartLines, firstItemLines, nextTurn } from "@/lib/winky-cart";

/** Cada cuánto llora por el carrito vacío. */
const sadEverySeconds = 5 * 60;
/** Si no se puede oír, el mensaje sale escrito y se queda este rato. */
const writtenMs = 8000;

/** Winky y el carrito: llega con un violín a quien lleva cinco minutos sin poner nada, y tira fuegos artificiales cuando pone lo primero. */
export default function CartWinky({ waiting, hidden, firstAdds, language }: {
  /** Con la sesión abierta, sin nada en el carrito y sin haber pedido en esta visita. */
  waiting: boolean;
  /** Hay algo abierto encima de la tienda: espera a que lo cierre. */
  hidden: boolean;
  /** Cuántas veces ha puesto lo primero en un carrito vacío desde que abrió la página. */
  firstAdds: number;
  language: Language;
}) {
  const [sad, setSad] = useState(0);
  const [party, setParty] = useState(0);
  const [seen, setSeen] = useState(false);
  /** Terminó la música: "talking" da el mensaje, y "written" lo enseña si no se puede oír. */
  const [message, setMessage] = useState<"talking" | "written" | null>(null);
  const { talking, say, hush, audible } = useWinkyVoice(true);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  // Solo cuenta el tiempo con la tienda a la vista. Al cerrar el mensaje empieza otra vez.
  useEffect(() => {
    if (!waiting || sad) return;
    let seconds = 0;
    const timer = window.setInterval(() => {
      if (document.visibilityState !== "visible") return;
      seconds += 1;
      if (seconds < sadEverySeconds || hiddenRef.current || document.querySelector(".winky-stage, .greeting, .staff-dialog")) return;
      window.clearInterval(timer);
      setSeen(false);
      setMessage(null);
      setSad(nextTurn("violin"));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sad, waiting]);

  useEffect(() => {
    if (!sad) return;
    let active = true;
    arriveAndTalk({ arrival: "violin", voice: () => fetchVoice({ cart: "empty", turn: sad, language }), active: () => active, audible, say, show: () => setSeen(true), landed: () => setMessage("talking") })
      .catch((error: unknown) => { console.warn("No se pudo oír a Winky.", error); return false; })
      .then((heard) => { if (active && heard) setSad(0); else if (active) setMessage("written"); });
    return () => { active = false; hush(); };
  }, [audible, hush, language, sad, say]);

  // Sin permiso para sonar no hay voz que esperar.
  useEffect(() => {
    if (!message || talking) return;
    const timer = window.setTimeout(() => { if (message === "written") setSad(0); else setMessage("written"); }, writtenMs);
    return () => window.clearTimeout(timer);
  }, [message, talking]);

  const countedRef = useRef(firstAdds);
  useEffect(() => {
    if (countedRef.current === firstAdds) return;
    countedRef.current = firstAdds;
    setSad(0);
    setSeen(false);
    setParty(nextTurn("fiesta"));
  }, [firstAdds]);
  useEffect(() => {
    if (!party) return;
    let active = true;
    arrive({ arrival: "fiesta", active: () => active, audible, say, show: () => setSeen(true) })
      .catch((error: unknown) => console.warn("No se pudo ver la celebración de Winky.", error)).finally(() => { if (active) setParty(0); });
    return () => { active = false; hush(); };
  }, [audible, hush, party, say]);

  if (party && seen) return (
    // No hay nada que contestar: se va sola, o con un toque.
    <div className="winky-stage is-party" role="status" style={{ "--run": `${arrivalMs("fiesta")}ms` } as CSSProperties} onClick={() => setParty(0)}>
      <WinkyFireworks />
      <WinkyRunner arrival="fiesta" />
      <strong>{firstItemLines[language][party % firstItemLines[language].length]}</strong>
    </div>
  );
  if (!sad || !seen) return null;
  return (
    // Sin cuadro: toca, da el mensaje hablando y se va sola.
    <div className={`winky-stage is-sad${message ? " is-telling" : ""}`} role="status" onClick={() => setSad(0)}>
      <WinkyRunner arrival="violin" />
      {message === "written" && <strong>{emptyCartLines[language][sad % emptyCartLines[language].length]}</strong>}
    </div>
  );
}
