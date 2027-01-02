"use client";

import { useEffect, useRef, useState, type CSSProperties } from "react";
import WinkyRunner from "@/components/winky-runner";
import WinkyStage from "@/components/winky-stage";
import { arrive, arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { arrivalMs, isOff } from "@/lib/winky-arrivals";
import { isStaffDevice, isStorePreview } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { emptyCartLine, nextTurn } from "@/lib/winky-cart";
import { isStageTaken } from "@/lib/winky-turn";

/** Cuánto espera con el carrito vacío para llorar la primera vez, y cada cuánto después. */
const firstMs = 60_000;
const againMs = 5 * 60_000;
/** Con los botones ya a la vista, si nadie toca nada el cuadro se va solo: abierto, no dejaría pasar a Winky por la tienda. */
const closeMs = 20_000;
/** Sin haber tocado la página, el navegador no la deja hablar y nunca termina de decirlo: los botones salen a los 20 segundos de estar callada, y de ahí los mismos 20. */
const silentCloseMs = 40_000;
/** Desde cuándo está sin poner nada, la última vez que se vio la página abierta y si Winky ya salió. Vive en la pestaña: volver a cargar la tienda, o tocar el logo, no empieza la cuenta de nuevo. */
const sinceKey = "winkel-carrito-vacio";
function isTime() {
  const now = Date.now();
  const [since, last, came] = (window.sessionStorage.getItem(sinceKey) ?? "").split(",").map(Number);
  // Si cerró la página y volvió mucho después, es otra visita.
  const same = Boolean(since && last && now - last < againMs);
  const start = same ? since : now;
  window.sessionStorage.setItem(sinceKey, `${start},${now},${same && came ? 1 : 0}`);
  return now - start >= (same && came ? againMs : firstMs);
}
/** La cuenta empieza otra vez. "came": Winky ya salió, y la próxima tarda más. */
function restart(came = Boolean(Number((window.sessionStorage.getItem(sinceKey) ?? "").split(",")[2]))) {
  window.sessionStorage.setItem(sinceKey, `${Date.now()},${Date.now()},${came ? 1 : 0}`);
}

/** Winky y el carrito: toca el violín, callada, a quien lleva un minuto sin poner nada, y después cada cinco, y al terminar le habla en su cuadro; y cuando pone lo primero, pasa volando en su carrito. */
export default function CartWinky({ signedIn, waiting, filled, bought, firstAdds, language, t, onShop }: {
  /** Sin sesión no se puede poner nada en el carrito: Winky no toca el violín. */
  signedIn: boolean;
  /** Sin nada en el carrito, con la sesión iniciada. */
  waiting: boolean;
  /** Ya puso algo: la cuenta empieza otra vez si se queda vacío. */
  filled: boolean;
  /** Acaba de hacer un pedido: Winky le da los cinco minutos, no el primero. */
  bought: boolean;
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

  useEffect(() => { if (filled) return () => restart(); }, [filled]);
  useEffect(() => { if (bought) restart(true); }, [bought]);
  useEffect(() => {
    const { data } = getSupabaseBrowserClient()?.auth.onAuthStateChange((event) => { if (event === "SIGNED_OUT") window.sessionStorage.removeItem(sinceKey); }) ?? {};
    return () => data?.subscription.unsubscribe();
  }, []);

  // Cuenta desde que está dentro, aunque mire otra pestaña; si se cumple mientras no está mirando, sale cuando vuelve. No importa qué tenga abierto en la tienda; solo espera si está escribiendo en su cuenta. Al cerrar el mensaje empieza otra vez.
  useEffect(() => {
    if (!waiting || sad) return;
    const timer = window.setInterval(() => {
      // Es para los clientes: al personal, que tiene la tienda abierta mientras trabaja, no le sale nunca.
      if (isStaffDevice() || isStorePreview()) return;
      const taken = isStageTaken();
      if (!isTime() || taken || isOff("violin") || document.visibilityState !== "visible" || document.querySelector(".greeting, .staff-dialog, .account-drawer :is(input, select, textarea):focus")) return;
      window.clearInterval(timer);
      restart(true);
      setSeen(false);
      setTold(false);
      setSad(nextTurn());
    }, 1000);
    return () => window.clearInterval(timer);
  }, [sad, waiting]);
  // Los cinco minutos se cuentan desde que se va, no desde que llegó.
  useEffect(() => { if (sad) return () => restart(true); }, [sad]);

  useEffect(() => {
    if (!sad) return;
    let active = true;
    arriveAndTalk({ arrival: "violin", patience: 1_000, voice: () => fetchVoice({ cart: "empty", turn: sad, language }), active: () => active, audible, say, show: () => setSeen(true) })
      .catch((error: unknown) => console.warn("No se pudo oír a Winky.", error)).finally(() => { if (active) setTold(true); });
    return () => { active = false; hush(); };
  }, [audible, hush, language, sad, say]);

  useEffect(() => {
    if (!sad || !seen || talking) return;
    const timer = window.setTimeout(() => setSad(0), told ? closeMs : silentCloseMs);
    return () => window.clearTimeout(timer);
  }, [sad, seen, talking, told]);

  // Puso algo mientras Winky venía o tocaba: ya no hace falta.
  useEffect(() => { if (filled) { setSad(0); setSeen(false); } }, [filled]);

  // Cerró la sesión con Winky a la vista.
  useEffect(() => { if (!signedIn) { setSad(0); setSeen(false); } }, [signedIn]);

  // Cuenta desde lo que ya había: solo celebra lo que se ponga desde ahora.
  const countedRef = useRef(firstAdds);
  const [riding, setRiding] = useState(false);
  useEffect(() => {
    if (countedRef.current === firstAdds) return;
    countedRef.current = firstAdds;
    if (!isOff("carrito")) setRide(firstAdds);
  }, [firstAdds]);
  useEffect(() => {
    if (!ride) return;
    let active = true;
    arrive({ arrival: "carrito", soon: true, active: () => active, audible, say, show: () => setRiding(true) })
      .catch((error: unknown) => console.warn("No se pudo ver a Winky en el carrito.", error)).finally(() => { if (active) { setRiding(false); setRide(0); } });
    return () => { active = false; hush(); };
  }, [audible, hush, ride, say]);

  // Pasa por encima sin estorbar: se puede seguir comprando mientras tanto.
  if (riding) return <div className="cart-ride" style={{ "--run": `${arrivalMs("carrito")}ms` } as CSSProperties}><WinkyRunner arrival="carrito" /></div>;
  if (!sad || !seen) return null;
  return (
    <WinkyStage key={sad} arrival="violin" talking={talking} done={told} color="#1e3a8a" title={t("¿Y esas compras?")} text={emptyCartLine(language, sad)}>
      <button className="is-main" type="button" autoFocus onClick={() => { setSad(0); onShop(); }}>{t("Ir de compras")}</button>
      <button type="button" onClick={() => setSad(0)}>{t("Cerrar")}</button>
    </WinkyStage>
  );
}
