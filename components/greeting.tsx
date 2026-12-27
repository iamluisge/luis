"use client";

import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import WinkyFigure from "@/components/winky-figure";
import { bark, useWinkyVoice, winkyTalks } from "@/components/use-winky-voice";
import { currentDayPart, firstNameOf, greetingOf, type DayPart } from "@/lib/greeting";
import { isRegionCode, regions, type Language } from "@/lib/i18n";
import { isStaffDevice, isStaffRole, isStorePreview } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const greetedKey = "winkel-saludo";
/** Lo que dura el saludo cuando no se puede oír. */
const writtenMs = 7000;
/** Por si el audio se queda trabado a la mitad. */
const longestVoiceMs = 15_000;
const storeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());

type Phase = "loading" | "written" | "speaking" | "leaving";
type Shown = { hello: string; welcome: string; part: DayPart; language: Language; turn: number; token?: string };

/** Cada saludo se pide una sola vez y se guarda en el dispositivo: después suena al instante. */
async function loadVoice({ hello, welcome, part, language, turn, token }: Shown) {
  // Aquí quedaron guardados los saludos con la voz de antes.
  void window.caches?.delete("winkel-voz").catch(() => false);
  const store = await window.caches?.open("winkel-voz-winky").catch(() => undefined);
  const key = `/voz/${encodeURIComponent(`${hello} ${welcome}`)}`;
  const saved = await store?.match(key);
  if (saved) return saved.blob();
  const response = await fetch("/api/greeting", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ part, language, turn }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  // La de reserva no se guarda: cuando vuelva la elegida, se oirá esa.
  if (response.headers.get("Content-Type")?.includes("natural")) await store?.put(key, response.clone()).catch((error: unknown) => console.warn("No se pudo guardar la voz del saludo.", error));
  return response.blob();
}

/**
 * Winky da la bienvenida, por escrito y con voz, al iniciar sesión y en la primera visita de cada día.
 * Se va solo al terminar. Con `staff` saluda al personal en el sistema; sin él, a los clientes en la tienda.
 */
export default function Greeting({ staff }: { staff?: { id: string; name: string } }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const { talking, say, hush } = useWinkyVoice();
  const staffId = staff?.id;
  const staffName = staff?.name ?? "";

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;

    async function greet(session: Session | null) {
      if (!active || (staffId && !session)) return;
      // En un equipo de la tienda no se saluda a quien solo mira; al cliente que inicia sesión, siempre.
      if (!staffId && !session && (isStaffDevice() || isStorePreview())) return;
      const visit = `${staffId ?? session?.user.id ?? "visita"}|${storeDay()}|${session?.user.last_sign_in_at ?? ""}`;
      if (window.localStorage.getItem(greetedKey) === visit) return;
      let name = staffName;
      if (!staffId && session) {
        const { data, error } = await supabase!.from("profiles").select("full_name, role").eq("id", session.user.id).maybeSingle();
        if (error) console.warn("No se pudo leer el nombre para el saludo.", error);
        if (!active || isStaffRole(data?.role)) return;
        name = data?.full_name ?? "";
      }
      // El aviso de Supabase puede llegar dos veces seguidas.
      if (window.localStorage.getItem(greetedKey) === visit) return;
      window.localStorage.setItem(greetedKey, visit);
      const region = window.localStorage.getItem("winkel-region");
      const language = !staffId && isRegionCode(region) ? regions[region].language : "es";
      const part = currentDayPart();
      setPhase("loading");
      const turn = Number(storeDay().slice(-2));
      setShown({ ...greetingOf(part, firstNameOf(name), language, turn), part, language, turn, token: session?.access_token });
    }

    // Supabase no permite pedirle datos dentro de su propio aviso: se saluda justo después.
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event === "INITIAL_SESSION" || event === "SIGNED_IN") window.setTimeout(() => void greet(session), 0);
    });
    return () => { active = false; data.subscription.unsubscribe(); };
  }, [staffId, staffName]);

  // Winky ladra y saluda.
  useEffect(() => {
    if (!shown) return;
    let active = true;
    const voice = loadVoice(shown);
    voice.catch(() => {});
    const forget = () => { for (const event of ["pointerup", "keydown"]) window.removeEventListener(event, unlock); };
    const unlock = () => { forget(); void attempt(); };
    async function attempt() {
      try {
        const source = await voice;
        if (!active) return;
        setPhase("speaking");
        const heard = await say([bark, { source: Promise.resolve(source) }], true);
        if (active) setPhase(heard ? "leaving" : "written");
      } catch (error) {
        if (!active) return;
        setPhase("written");
        // El navegador puede callar la voz hasta que la persona toque la pantalla: suena en el primer toque.
        if (error instanceof DOMException && error.name === "NotAllowedError") for (const event of ["pointerup", "keydown"]) window.addEventListener(event, unlock);
        else console.warn("No se pudo oír el saludo de Winky.", error);
      }
    }
    void attempt();
    return () => { active = false; forget(); hush(); };
  }, [hush, say, shown]);

  // Si abren a Winky, la bienvenida le deja la palabra.
  useEffect(() => {
    const yieldToWinky = () => setShown(null);
    window.addEventListener(winkyTalks, yieldToWinky);
    return () => window.removeEventListener(winkyTalks, yieldToWinky);
  }, []);

  useEffect(() => {
    if (!shown || phase === "loading") return;
    const timer = phase === "leaving"
      ? window.setTimeout(() => setShown(null), 400)
      : window.setTimeout(() => setPhase("leaving"), phase === "speaking" ? longestVoiceMs : writtenMs);
    return () => window.clearTimeout(timer);
  }, [phase, shown]);

  if (!shown) return null;
  return (
    <aside className={`greeting${phase === "leaving" ? " is-leaving" : ""}`} role="status">
      <WinkyFigure className="greeting-winky" talking={talking} />
      <span className="greeting-text" lang={shown.language}><strong>{shown.hello}</strong><small>{shown.welcome}</small></span>
    </aside>
  );
}
