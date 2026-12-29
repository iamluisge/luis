"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import WinkyFireworks, { PartyConfetti } from "@/components/winky-fireworks";
import WinkyRunner from "@/components/winky-runner";
import WinkyStage from "@/components/winky-stage";
import { arrive, arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { arrivalMs } from "@/lib/winky-arrivals";
import { emptyCartLines, firstItemLines, nextTurn } from "@/lib/winky-cart";

/** Cada cuánto llora por el carrito vacío. */
const sadEverySeconds = 5 * 60;

/** Winky y el carrito: toca el violín, callada, a quien lleva cinco minutos sin poner nada, y al terminar le habla en su cuadro; y tira fuegos artificiales cuando pone lo primero. */
export default function CartWinky({ waiting, hidden, firstAdds, language, t, onShop }: {
  /** Con la sesión abierta, sin nada en el carrito y sin haber pedido en esta visita. */
  waiting: boolean;
  /** Hay algo abierto encima de la tienda: espera a que lo cierre. */
  hidden: boolean;
  /** Cuántas veces ha puesto lo primero en un carrito vacío desde que abrió la página. */
  firstAdds: number;
  language: Language;
  t: Translate;
  /** «Ir de compras»: a la pestaña principal. */
  onShop: () => void;
}) {
  const [sad, setSad] = useState(0);
  const [party, setParty] = useState(0);
  const [seen, setSeen] = useState(false);
  /** La celebración cuyo confeti está cayendo. */
  const [rain, setRain] = useState(0);
  /** Terminó de hablar, o no se pudo oír: ya salen los botones. */
  const [told, setTold] = useState(false);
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
      setTold(false);
      setSad(nextTurn("violin"));
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sad, waiting]);

  useEffect(() => {
    if (!sad) return;
    let active = true;
    arriveAndTalk({ arrival: "violin", voice: () => fetchVoice({ cart: "empty", turn: sad, language }), active: () => active, audible, say, show: () => setSeen(true) })
      .catch((error: unknown) => console.warn("No se pudo oír a Winky.", error)).finally(() => { if (active) setTold(true); });
    return () => { active = false; hush(); };
  }, [audible, hush, language, sad, say]);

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
    arrive({ arrival: "fiesta", active: () => active, audible, say, show: () => { setSeen(true); setRain(party); } })
      .catch((error: unknown) => console.warn("No se pudo ver la celebración de Winky.", error)).finally(() => { if (active) setParty(0); });
    return () => { active = false; hush(); };
  }, [audible, hush, party, say]);

  // El confeti va aparte: cuando ella se va, lo que falta por caer sigue cayendo.
  const confetti = rain > 0 && <PartyConfetti key={rain} />;
  if (party && seen) return (
    // No hay nada que contestar: se va sola, o con un toque.
    <>
    {confetti}
    <div className="winky-stage is-party" role="status" style={{ "--run": `${arrivalMs("fiesta")}ms` } as CSSProperties} onClick={() => setParty(0)}>
      <WinkyFireworks />
      <WinkyRunner arrival="fiesta" />
      <strong>{firstItemLines[language][party % firstItemLines[language].length]}</strong>
    </div>
    </>
  );
  if (!sad || !seen) return <>{confetti}</>;
  return (
    <WinkyStage key={sad} arrival="violin" talking={talking} done={told} color="#1e3a8a" title={t("¿Y esas compras?")} text={emptyCartLines[language][sad % emptyCartLines[language].length]}>
      <button className="is-main" type="button" autoFocus onClick={() => { setSad(0); onShop(); }}>{t("Ir de compras")}</button>
      <button type="button" onClick={() => setSad(0)}>{t("Cerrar")}</button>
    </WinkyStage>
  );
}
