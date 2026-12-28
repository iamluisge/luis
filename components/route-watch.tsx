"use client";

import { useEffect, useRef, useState } from "react";
import WinkyStage from "@/components/winky-stage";
import { arrive, bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { OutsideRoute } from "@/lib/deliveries";
import { chosenLanguage } from "@/lib/language";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { nextArrival, type Arrival } from "@/lib/winky-arrivals";
import { lockVoice } from "@/lib/winky-audio";

/** Winky sale a avisar que hay un cliente que no queda en la ruta de hoy, y lo dice en voz alta. */
export default function RouteWatch({ found, busy, onRemove, onKeep }: { found: OutsideRoute; busy: boolean; onRemove: () => void; onKeep: () => void }) {
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const [heard, setHeard] = useState(false);
  const { talking, say, hush, audible } = useWinkyVoice();
  const places = [...new Set(found.stops.map(({ place }) => place))];
  const count = found.stops.length;
  const spoken = useRef({ main: found.main, places, count });
  spoken.current = { main: found.main, places, count };
  const subject = found.stops.map(({ delivery }) => delivery.id).sort().join();

  useEffect(() => {
    let active = true;
    setArrival(null);
    setHeard(false);
    async function speak() {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const voice = fetchVoice({ outside: spoken.current, language: chosenLanguage() }, data.session?.access_token);
      voice.catch(() => {});
      if (!active) return;
      const coming = nextArrival();
      await arrive({ arrival: coming, active: () => active, audible, say, show: () => setArrival(coming) });
      while (active) {
        await audible();
        if (!active) return;
        try {
          await say([bark, { source: voice }]);
          return;
        } catch (error) {
          // El navegador le quitó la voz: vuelve a intentarlo con el próximo toque.
          if (!(error instanceof DOMException && error.name === "NotAllowedError")) throw error;
          lockVoice();
        }
      }
    }
    speak().catch((error: unknown) => console.warn("No se pudo oír a Winky.", error)).finally(() => { if (active) setHeard(true); });
    return () => { active = false; hush(); };
  }, [audible, hush, say, subject]);

  return (
    <WinkyStage key={subject} arrival={arrival} talking={talking} done={heard} color="#e5122d" title={count === 1 ? "⚠️ Hay un cliente fuera de ruta" : `⚠️ Hay ${count} clientes fuera de ruta`} text={`La ruta de hoy es para ${found.main}. ${count === 1 ? "Este no queda" : "Estos no quedan"} de camino, y andamos en vehículo, no en avión.`}
      list={<ul>{found.stops.map(({ delivery, place, km }) => <li key={delivery.id}><span><strong>N.º {delivery.number} · {delivery.customer}</strong>{place}: serían unos {km} km más</span></li>)}</ul>}>
      <button className="is-main" type="button" disabled={busy} onClick={onRemove}>{count === 1 ? "Quitarlo de la ruta" : "Quitarlos de la ruta"}</button>
      <button type="button" disabled={busy} onClick={onKeep}>{count === 1 ? "Llevarlo de todos modos" : "Llevarlos de todos modos"}</button>
    </WinkyStage>
  );
}
