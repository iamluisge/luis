"use client";

import type { Session } from "@supabase/supabase-js";
import { useEffect, useState } from "react";
import WinkyFigure from "@/components/winky-figure";
import { bark, useWinkyVoice, winkyTalks } from "@/components/use-winky-voice";
import { currentDayPart, firstNameOf, greetingOf, takeWelcome, type DayPart } from "@/lib/greeting";
import { isRegionCode, regions, type Language } from "@/lib/i18n";
import { isStaffDevice, isStaffRole, isStorePreview } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { lockVoice } from "@/lib/winky-audio";
import { drawingReady, greetingTurn, whenVisible } from "@/lib/winky-turn";

const greetedKey = "winkel-saludo";
/** Lo que dura el saludo cuando no se puede oír. */
const writtenMs = 7000;
/** Lo que espera a la vista el primer toque de quien llega sin cuenta. */
const silentMs = 15_000;
/** A quien llega sin cuenta se le saluda al abrir la página, y otra vez si vuelve después de este rato. */
const visitKey = "winkel-visita";
const visitMs = 10 * 60_000;
const greetedVisitor = () => Date.now() - Number(window.sessionStorage.getItem(visitKey)) < visitMs;
/** Por si el audio se queda trabado a la mitad. */
const longestVoiceMs = 15_000;
const storeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(Date.now());
const dayParts: DayPart[] = ["morning", "afternoon", "night"];

/** silent: la visita ya ve el saludo, y la voz llega con su primer toque. */
type Phase = "loading" | "silent" | "written" | "speaking" | "leaving";
type Shown = { name: string; hello: string; welcome: string; part: DayPart; language: Language; turn: number; next: number; token?: string };

type Line = { piece: "hello" | "welcome"; text: string; part: DayPart; language: Language; turn: number; token?: string };

/** Pide una frase y la guarda en el dispositivo. */
async function fetchLine({ piece, text, part, language, turn, token }: Line) {
  const response = await fetch("/api/greeting", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    body: JSON.stringify({ piece, part, language, turn }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  const store = await openStore();
  await store?.put(keyOf(text), response.clone()).catch((error: unknown) => console.warn("No se pudo guardar la voz del saludo.", error));
  return response.blob();
}
const openStore = async () => window.caches?.open("winkel-voz-winky").catch(() => undefined);
const keyOf = (text: string) => `/voz/${encodeURIComponent(text)}`;
const savedLine = async (text: string) => (await openStore())?.match(keyOf(text));

/** El saludo va en dos frases: la que lleva el nombre es corta y sirve todos los días. Si ya está guardada, suena al instante. */
async function loadLine(line: Line) {
  return (await savedLine(line.text))?.blob() ?? fetchLine(line);
}

/** Deja listo lo que se dirá la próxima vez. La voz de reserva se vuelve a pedir, por si ya volvió la elegida. */
async function prepare(lines: Line[]) {
  for (const line of lines) {
    const saved = await savedLine(line.text);
    if (!saved?.headers.get("Content-Type")?.includes("natural")) await fetchLine(line);
  }
}

/**
 * Winky da la bienvenida, por escrito y con voz, al iniciar sesión y en la primera visita de cada día.
 * Se va solo al terminar. Con `staff` saluda al personal en el sistema; sin él, a los clientes en la tienda.
 */
export default function Greeting({ staff }: { staff?: { id: string; name: string } }) {
  const [shown, setShown] = useState<Shown | null>(null);
  const [phase, setPhase] = useState<Phase>("loading");
  const { talking, say, hush, audible } = useWinkyVoice(!staff);
  const staffId = staff?.id;
  const staffName = staff?.name ?? "";

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    // Hasta saber si hay que saludar, nadie más sale.
    greetingTurn("deciding", true);

    async function greet(session: Session | null) {
      // En una pestaña que nadie mira se oiría sin verse: espera a que la abran.
      await whenVisible();
      if (!active || (staffId && !session)) return;
      // En un equipo de la tienda no se saluda a quien solo mira; al cliente que inicia sesión, siempre.
      if (!staffId && !session && (isStaffDevice() || isStorePreview())) return;
      const visit = `${session?.user.id}|${storeDay()}|${session?.user.last_sign_in_at ?? ""}`;
      if (session ? window.localStorage.getItem(greetedKey) === visit : greetedVisitor()) return;
      let name = staffName;
      if (!staffId && session) {
        const { data, error } = await supabase!.from("profiles").select("full_name, role").eq("id", session.user.id).maybeSingle();
        if (error) console.warn("No se pudo leer el nombre para el saludo.", error);
        if (!active || isStaffRole(data?.role)) return;
        name = data?.full_name ?? "";
      }
      // El aviso de Supabase puede llegar dos veces seguidas.
      if (session ? window.localStorage.getItem(greetedKey) === visit : greetedVisitor()) return;
      if (session) window.localStorage.setItem(greetedKey, visit);
      else window.sessionStorage.setItem(visitKey, String(Date.now()));
      const region = window.localStorage.getItem("winkel-region");
      const language = !staffId && isRegionCode(region) ? regions[region].language : "es";
      const part = currentDayPart();
      setPhase("loading");
      const { turn, next } = takeWelcome(language);
      setShown({ name: firstNameOf(name), ...greetingOf(part, firstNameOf(name), language, turn), part, language, turn, next, token: session?.access_token });
    }

    // Supabase no permite pedirle datos dentro de su propio aviso: se saluda justo después.
    const { data } = supabase.auth.onAuthStateChange((event, session) => {
      if (event !== "INITIAL_SESSION" && event !== "SIGNED_IN") return;
      greetingTurn("deciding", true);
      window.setTimeout(() => void greet(session).finally(() => greetingTurn("deciding", false)), 0);
    });
    return () => { active = false; greetingTurn("deciding", false); data.subscription.unsubscribe(); };
  }, [staffId, staffName]);

  // Aunque no se vea, porque aún espera la voz, el turno sigue siendo suyo.
  useEffect(() => {
    greetingTurn("shown", shown !== null);
    return () => greetingTurn("shown", false);
  }, [shown]);

  // Winky ladra y saluda.
  useEffect(() => {
    if (!shown) return;
    let active = true;
    const greeting = shown;
    const lineOf = (piece: Line["piece"], part = greeting.part, turn = greeting.turn): Line =>
      ({ piece, text: greetingOf(part, greeting.name, greeting.language, turn)[piece], part, turn, language: greeting.language, token: piece === "hello" ? greeting.token : undefined });
    const voices = [lineOf("hello"), lineOf("welcome")].map(loadLine);
    for (const voice of voices) voice.catch(() => {});
    const drawing = drawingReady();
    async function attempt() {
      while (active) {
        // Con cuenta, el saludo sale junto con la voz. A la visita se le muestra enseguida, aunque el navegador aún no deje sonar nada.
        const early = greeting.token ? undefined : window.setTimeout(() => { if (active) setPhase("silent"); }, 300);
        await Promise.all([audible(), drawing]);
        window.clearTimeout(early);
        // Si el toque fue para entrar a su cuenta, recibirá el suyo, con su nombre, al terminar.
        if (!greeting.token && document.querySelector(".account-drawer")) {
          do await new Promise((next) => window.setTimeout(next, 350));
          while (active && document.querySelector(".account-submit:disabled"));
        }
        if (!active) return;
        try {
          setPhase("speaking");
          // Ladra de una vez: mientras tanto termina de llegar la voz.
          const heard = await say([bark, ...voices.map((source) => ({ source }))], true);
          if (active) setPhase(heard ? "leaving" : "written");
          if (heard) await prepare([...dayParts.map((part) => lineOf("hello", part)), lineOf("welcome", greeting.part, greeting.next)]).catch((error: unknown) => console.warn("No se pudo preparar el próximo saludo.", error));
          return;
        } catch (error) {
          if (!active) return;
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            setPhase("loading");
            lockVoice();
          } else {
            setPhase("written");
            console.warn("No se pudo oír el saludo de Winky.", error);
            return;
          }
        }
      }
    }
    void attempt();
    return () => { active = false; hush(); };
  }, [audible, hush, say, shown, staffId]);

  // Si abren a Winky, la bienvenida le deja la palabra.
  useEffect(() => {
    const yieldToWinky = () => setShown(null);
    window.addEventListener(winkyTalks, yieldToWinky);
    return () => window.removeEventListener(winkyTalks, yieldToWinky);
  }, []);

  useEffect(() => {
    if (!shown || phase === "loading") return;
    const timer = phase === "silent"
      ? window.setTimeout(() => setPhase("loading"), silentMs)
      : phase === "leaving"
      ? window.setTimeout(() => setShown(null), 400)
      : window.setTimeout(() => setPhase("leaving"), phase === "speaking" ? longestVoiceMs : writtenMs);
    return () => window.clearTimeout(timer);
  }, [phase, shown]);

  if (!shown || phase === "loading") return null;
  return (
    <aside className={`greeting${phase === "leaving" ? " is-leaving" : ""}`} role="status">
      <i className={`winky-enter is-${shown.turn % 4}`}><WinkyFigure className="greeting-winky" talking={talking} /></i>
      <span className="greeting-text" lang={shown.language}><strong>{shown.hello}</strong><small>{shown.welcome}</small></span>
    </aside>
  );
}
