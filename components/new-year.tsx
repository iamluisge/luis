"use client";

import { useEffect, useRef, useState } from "react";
import { arrive, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyStage from "@/components/winky-stage";
import type { Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { isOff } from "@/lib/winky-arrivals";
import { refreshOff } from "@/lib/winky-off";

/** Del 1 al 10 de enero de 2027, hora de aquí. Fuera de esos días ni se pregunta. */
const first = Date.parse("2027-01-01T00:00:00-04:00");
const end = Date.parse("2027-01-11T00:00:00-04:00");
const asIs: Translate = (text) => text;

/** Winky felicita el Año Nuevo a quien inició sesión, una sola vez por cuenta. Antes de cerrarlo se puede repetir, para grabarlo. */
export default function NewYear({ hidden = false, staff = false, onDone, t = asIs }: { /** Hay algo abierto encima: espera. */ hidden?: boolean; staff?: boolean; /** Ya no va a salir, o la persona lo cerró. */ onDone?: () => void; t?: Translate }) {
  const [round, setRound] = useState(0);
  const [shown, setShown] = useState(false);
  const { talking, say, hush, audible } = useWinkyVoice(true);
  const hiddenRef = useRef(hidden);
  hiddenRef.current = hidden;
  const done = useRef(onDone);
  done.current = onDone;

  useEffect(() => {
    const now = Date.now();
    if (now < first || now >= end) return done.current?.();
    let active = true;
    void getSupabaseBrowserClient()!.rpc("new_year_pending").then(async ({ data, error }) => {
      if (error) console.warn("No se pudo saber si ya vio el saludo de Año Nuevo.", error);
      await refreshOff();
      if (!active) return;
      if (data === true && !isOff("anonuevo")) setRound(1);
      else done.current?.();
    });
    return () => { active = false; };
  }, []);

  const ready = round > 0 && (shown || !hidden);
  useEffect(() => {
    if (!ready) return;
    let active = true;
    arrive({ arrival: "anonuevo", active: () => active && !hiddenRef.current, audible, say, show: () => {
      setShown(true);
      if (round === 1) void getSupabaseBrowserClient()!.rpc("mark_new_year_seen").then(({ error }) => { if (error) console.error("No se pudo guardar que ya vio el saludo de Año Nuevo.", error); });
    } }).catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    return () => { active = false; hush(); };
  }, [audible, hush, ready, round, say]);

  if (!shown || round === 0) return null;
  return (
    <WinkyStage key={round} arrival="anonuevo" talking={talking} color="#b8860b" title={t("🎉 ¡Feliz Año Nuevo 2027!")} text={t(staff ? "Gracias por tu esfuerzo y por ser parte del equipo. ¡Que este año te traiga salud, alegría y muchas bendiciones!" : "Gracias por acompañarnos. ¡Que este año te traiga salud, alegría y muchas bendiciones! Con cariño, tu familia de Winkel.")}>
      <button className="is-main" type="button" onClick={() => { setRound(0); setShown(false); onDone?.(); }}>{t("¡Gracias, Winky!")}</button>
      <button type="button" onClick={() => { setShown(false); setRound((current) => current + 1); }}>{t("🎥 Repetir el saludo")}</button>
    </WinkyStage>
  );
}
