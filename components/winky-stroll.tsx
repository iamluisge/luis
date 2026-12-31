"use client";

import { useEffect, useState, type CSSProperties } from "react";
import { arrive, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyRunner from "@/components/winky-runner";
import { arrivalMs, nextArrival, someArrivals, type Arrival } from "@/lib/winky-arrivals";
import { refreshOff } from "@/lib/winky-off";
import { isStageTaken, wait } from "@/lib/winky-turn";

/** Cada cuánto pasa Winky por la tienda. */
const everyMs = 3 * 60_000;
/** Fuera más de esto, es otra visita. Menos, solo miró otra cosa en el teléfono: la cuenta sigue. */
const awayMs = 30 * 60_000;
/** Cuánto espera después de la última tecla: a quien está escribiendo no se le tapa lo que escribe. */
const typingMs = 5_000;
/** Cuándo pasó por última vez y cuándo se vio la página abierta. Vive en la pestaña: volver a cargar la tienda no empieza la cuenta de nuevo. */
const lastKey = "winkel-winky-paseo";
const busy = ".winky-panel, .greeting, .staff-dialog";

function isTime() {
  const now = Date.now();
  const [since, seen] = (window.sessionStorage.getItem(lastKey) ?? "").split(",").map(Number);
  // Si cerró la página y volvió mucho después, es otra visita.
  const start = since && seen && now - seen < awayMs ? since : now;
  window.sessionStorage.setItem(lastKey, `${start},${now}`);
  return now - start >= everyMs;
}

/** Los tres minutos se cuentan desde que se va. */
const restart = () => window.sessionStorage.setItem(lastKey, `${Date.now()},${Date.now()}`);

/** Winky pasa por la tienda haciendo una payasada, sin cuadro, sin texto y sin estorbar. "firstAdds": acaba de poner lo primero en el carrito, y le toca pasar en su carrito. */
export default function WinkyStroll({ firstAdds }: { firstAdds: number }) {
  const [turn, setTurn] = useState(0);
  const [shown, setShown] = useState<Arrival | null>(null);
  const { say, hush, audible } = useWinkyVoice(true);

  useEffect(() => {
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    let active = true;
    let out = false;
    let typed = 0;
    const type = () => { typed = Date.now(); };
    document.addEventListener("input", type, true);
    async function pass() {
      out = true;
      await Promise.race([refreshOff(), wait(3_000)]);
      if (!active || !someArrivals()) return;
      const arrival = nextArrival();
      // La bienvenida puede quedarse esperando un toque: si no se está viendo, no se espera por ella.
      await arrive({ arrival, patience: 1_000, recordedOnly: true, active: () => active, audible, say, show: () => setShown(arrival) });
    }
    const timer = window.setInterval(() => {
      // Si el violín u otra está saliendo, se queda esperando su turno: ya le toca, y sale cuando esa se vaya.
      const taken = isStageTaken();
      if (out || !isTime() || taken || document.visibilityState !== "visible" || Date.now() - typed < typingMs || document.querySelector(busy)) return;
      pass().catch((error: unknown) => console.warn("No se pudo ver a Winky.", error)).finally(() => {
        if (!active) return;
        out = false;
        restart();
        setShown(null);
        setTurn((value) => value + 1);
      });
    }, 1000);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("input", type, true);
      if (!out) return;
      restart();
      hush();
      setShown(null);
    };
  }, [audible, firstAdds, hush, say, turn]);

  return shown && <div className="winky-stroll" style={{ "--run": `${arrivalMs(shown)}ms` } as CSSProperties}><WinkyRunner arrival={shown} /></div>;
}
