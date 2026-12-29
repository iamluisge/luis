"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import WinkyRunner from "@/components/winky-runner";
import WinkyStage from "@/components/winky-stage";
import { arrive, arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { arrivalMs } from "@/lib/winky-arrivals";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { emptyCartLines, nextTurn } from "@/lib/winky-cart";

/** Cada cuánto llora por el carrito vacío. */
const sadEveryMs = 5 * 60_000;
/** Desde cuándo está sin poner nada, y la última vez que se vio la página abierta. Vive en la pestaña: volver a cargar la tienda, o tocar el logo, no empieza la cuenta de nuevo. */
const sinceKey = "winkel-carrito-vacio";
function emptySince() {
  const now = Date.now();
  const [since, last] = (window.sessionStorage.getItem(sinceKey) ?? "").split(",").map(Number);
  // Si cerró la página y volvió mucho después, es otra visita.
  const start = since && last && now - last < sadEveryMs ? since : now;
  window.sessionStorage.setItem(sinceKey, `${start},${now}`);
  return start;
}

/** Winky y el carrito: toca el violín, callada, a quien lleva cinco minutos sin poner nada, y al terminar le habla en su cuadro; y cuando pone lo primero, pasa volando en su carrito. */
export default function CartWinky({ waiting, filled, hidden, firstAdds, language, t, onShop }: {
  /** Con la sesión abierta, sin nada en el carrito y sin haber pedido en esta visita. */
  waiting: boolean;
  /** Ya puso algo, o ya pidió: la cuenta empieza otra vez si se queda vacío. */
  filled: boolean;
  /** Hay algo abierto encima de la tienda: espera a que lo cierre. */
  hidden: boolean;
  /** Cuántas veces ha puesto lo primero en un carrito vacío desde que abrió la página. */
  firstAdds: number;
  language: Language;
  t: Translate;
  /** «Ir de compras»: a la pestaña principal, donde están todos los productos. */
  onShop: () => void;
}) {
  const [sad, setSad] = useState(0);
  const [ride, setRide] = useState(0);
  const [seen, setSeen] = useState(false);
  /** Terminó de hablar, o no se pudo oír: ya salen los botones. */
  const [told, setTold] = useState(false);
  const { talking, say, hush, audible } = useWinkyVoice(true);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  useEffect(() => { if (filled) window.sessionStorage.removeItem(sinceKey); }, [filled]);
  useEffect(() => {
    const { data } = getSupabaseBrowserClient()?.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") window.sessionStorage.removeItem(sinceKey); }) ?? {};
    return () => data?.subscription.unsubscribe();
  }, []);

  // Cuenta desde que está dentro, aunque mire otra pestaña; si se cumple mientras no está mirando, sale cuando vuelve. Al cerrar el mensaje empieza otra vez.
  useEffect(() => {
    if (!waiting || sad) return;
    const timer = window.setInterval(() => {
      const waited = Date.now() - emptySince();
      if (waited < sadEveryMs || document.visibilityState !== "visible" || hiddenRef.current || document.querySelector(".winky-stage, .greeting, .staff-dialog")) return;
      window.clearInterval(timer);
      window.sessionStorage.removeItem(sinceKey);
      setSeen(false);
      setTold(false);
      setSad(nextTurn());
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

  // Puso algo mientras Winky venía o tocaba: ya no hace falta.
  useEffect(() => { if (filled) { setSad(0); setSeen(false); } }, [filled]);

  // Cuenta desde lo que ya había: solo celebra lo que se ponga desde ahora.
  const countedRef = useRef(firstAdds);
  const [riding, setRiding] = useState(false);
  useEffect(() => {
    if (countedRef.current === firstAdds) return;
    countedRef.current = firstAdds;
    setRide(firstAdds);
  }, [firstAdds]);
  useEffect(() => {
    if (!ride) return;
    let active = true;
    arrive({ arrival: "carrito", active: () => active, audible, say, show: () => setRiding(true) })
      .catch((error: unknown) => console.warn("No se pudo ver a Winky en el carrito.", error)).finally(() => { if (active) { setRiding(false); setRide(0); } });
    return () => { active = false; hush(); };
  }, [audible, hush, ride, say]);

  // Pasa por encima sin estorbar: se puede seguir comprando mientras tanto.
  if (riding) return <div className="cart-ride" style={{ "--run": `${arrivalMs("carrito")}ms` } as CSSProperties}><WinkyRunner arrival="carrito" /></div>;
  if (!sad || !seen) return null;
  return (
    <WinkyStage key={sad} arrival="violin" talking={talking} done={told} color="#1e3a8a" title={t("¿Y esas compras?")} text={emptyCartLines[language][sad % emptyCartLines[language].length]}>
      <button className="is-main" type="button" autoFocus onClick={() => { setSad(0); onShop(); }}>{t("Ir de compras")}</button>
      <button type="button" onClick={() => setSad(0)}>{t("Cerrar")}</button>
    </WinkyStage>
  );
}
