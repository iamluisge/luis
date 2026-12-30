"use client";

import { useEffect, useRef, useState } from "react";
import WinkyStage from "@/components/winky-stage";
import { arrive, useWinkyVoice } from "@/components/use-winky-voice";
import type { Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { isOff, nextArrival, type Arrival } from "@/lib/winky-arrivals";
import { refreshOff } from "@/lib/winky-off";

/** Después de la bienvenida, Winky pregona con su megáfono que hay ofertas nuevas. La cuenta recuerda que ya se le avisó: no se repite hasta que entren otras. */
export default function OfferNews({ hidden, onSee, t }: { hidden: boolean; onSee: () => void; t: Translate }) {
  const [count, setCount] = useState(0);
  const [shown, setShown] = useState(false);
  /** Con el megáfono desactivado, el aviso llega de otra manera. */
  const [arrival, setArrival] = useState<Arrival>("megafono");
  const { talking, say, hush, audible } = useWinkyVoice(true);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;

  useEffect(() => {
    void getSupabaseBrowserClient()!.rpc("new_offers").then(async ({ data, error }) => {
      if (error) return console.warn("No se pudo saber si hay ofertas nuevas.", error);
      await refreshOff();
      if (Number(data) > 0 && isOff("megafono")) setArrival(nextArrival());
      setCount(Number(data));
    });
  }, []);

  const ready = count > 0 && (shown || !hidden);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    arrive({ arrival, active: () => active && !hiddenRef.current, audible, say, show: () => {
      setShown(true);
      void getSupabaseBrowserClient()!.rpc("offers_seen").then(({ error }) => { if (error) console.error("No se pudo guardar que se le avisó de las ofertas.", error); });
    } }).catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    return () => { active = false; hush(); };
  }, [arrival, audible, hush, ready, say]);

  if (!shown || count === 0) return null;
  const close = () => setCount(0);
  return (
    <WinkyStage arrival={arrival} talking={talking} color="#e5122d" title={t("🔥 ¡Llegaron las ofertas!")} text={count === 1 ? t("Hay un artículo nuevo en oferta. ¡Corra, antes de que se acabe!") : t("Hay {count} artículos nuevos en oferta. ¡Corra, antes de que se acaben!", { count })}>
      <button className="is-main" type="button" onClick={() => { close(); onSee(); }}>{t("Ver las ofertas")}</button>
      <button type="button" onClick={close}>{t("Cerrar")}</button>
    </WinkyStage>
  );
}
