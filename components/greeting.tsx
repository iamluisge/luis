"use client";

import type { Session } from "@supabase/supabase-js";
import { useEffect, useRef, useState } from "react";
import WinkyFigure from "@/components/winky-figure";
import { bark, useWinkyVoice, winkyTalks } from "@/components/use-winky-voice";
import { currentDayPart, firstNameOf, greetingOf, takeWelcome, type DayPart } from "@/lib/greeting";
import { translate, type Language } from "@/lib/i18n";
import { chosenLanguage } from "@/lib/language";
import { isStaffRole, isStorePreview } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { lockVoice } from "@/lib/winky-audio";
import { drawingReady, greetingTurn, wait, whenVisible } from "@/lib/winky-turn";

const greetedKey = "winkel-saludo";
/** Lo que dura el saludo cuando no se puede oír. */
const writtenMs = 7000;
/** Si con el permiso de sonar la voz no arranca en este tiempo, no sale: un saludo mudo o tardío estorba. */
const startMs = 10_000;
/** A quien llega sin cuenta se le saluda una sola vez por visita, aunque recargue o pase a otra página. */
const visitKey = "winkel-visita";
const visitMs = 4 * 60 * 60_000;
const greetedVisitor = () => Date.now() - Number(window.sessionStorage.getItem(visitKey)) < visitMs;
/** A quién ya se está saludando en esta página: el aviso de Supabase puede llegar dos veces. */
const greeting = new Set<string>();
/** Por si el audio se queda trabado a la mitad. */
const longestVoiceMs = 40_000;
const storeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(Date.now());
const dayParts: DayPart[] = ["morning", "afternoon", "night"];

/** loading: todavía no se ve. El teléfono no deja sonar nada antes del primer toque, así que sale con él, ya hablando. */
type Phase = "loading" | "written" | "speaking" | "leaving";
type Shown = { name: string; hello: string; welcome: string; part: DayPart; language: Language; turn: number; next: number; token?: string; /** Con cuenta: quién y qué día. */ visit?: string };

type Line = { piece: "hello" | "welcome"; text: string; part: DayPart; language: Language; turn: number; token?: string };

function markGreeted({ visit }: Shown) {
  if (visit) window.localStorage.setItem(greetedKey, visit);
  else window.sessionStorage.setItem(visitKey, String(Date.now()));
}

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
  const { muted, toggleMuted, talking, say, hush, audible } = useWinkyVoice(!staff);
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
      // La vista previa de la tienda es del personal, que ya tiene su saludo.
      if (!staffId && !session && isStorePreview()) return;
      const visit = `${session?.user.id}|${storeDay()}|${session?.user.last_sign_in_at ?? ""}`;
      if (session ? window.localStorage.getItem(greetedKey) === visit : greetedVisitor()) return;
      let name = staffName;
      if (!staffId && session) {
        const { data, error } = await supabase!.from("profiles").select("full_name, role").eq("id", session.user.id).maybeSingle();
        if (error) console.warn("No se pudo leer el nombre para el saludo.", error);
        if (!active || isStaffRole(data?.role)) return;
        name = data?.full_name ?? "";
      }
      const who = session ? visit : "visita";
      if (!active || greeting.has(who)) return;
      greeting.add(who);
      const language = chosenLanguage();
      const part = currentDayPart();
      setPhase("loading");
      const { turn, next } = takeWelcome(language);
      setShown({ name: firstNameOf(name), ...greetingOf(part, firstNameOf(name), language, turn), part, language, turn, next, token: session?.access_token, visit: session ? visit : undefined });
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

  /** Ya se empezó a oír el saludo de ahora. */
  const begun = useRef(false);
  // El cuadro sale en el momento en que suena, y desde ahí se da por saludado: no vuelve a salir.
  useEffect(() => {
    if (!shown || !talking) return;
    begun.current = true;
    markGreeted(shown);
    setPhase((current) => current === "loading" ? "speaking" : current);
  }, [shown, talking]);

  // Winky ladra y saluda.
  useEffect(() => {
    if (!shown) return;
    let active = true;
    const current = shown;
    const lineOf = (piece: Line["piece"], part = current.part, turn = current.turn): Line =>
      ({ piece, text: greetingOf(part, current.name, current.language, turn)[piece], part, turn, language: current.language, token: piece === "hello" ? current.token : undefined });
    const load = () => {
      const loading = [lineOf("hello"), lineOf("welcome")].map(loadLine);
      for (const voice of loading) voice.catch(() => {});
      return loading;
    };
    // Una conexión floja, casi siempre la del teléfono: se pide otra vez.
    const ready = Promise.all(load()).catch(() => wait(800).then(() => Promise.all(load())));
    ready.catch(() => {});
    begun.current = false;
    let late: number | undefined;
    const drawing = drawingReady();
    async function attempt() {
      while (active) {
        await audible();
        // Si el toque fue para entrar a su cuenta, recibirá el suyo, con su nombre, al terminar.
        if (!current.token && document.querySelector(".account-drawer")) {
          do await new Promise((next) => window.setTimeout(next, 350));
          while (active && document.querySelector(".account-submit:disabled"));
        }
        if (!active) return;
        window.clearTimeout(late);
        late = window.setTimeout(() => { if (active && !begun.current) setShown(null); }, startMs);
        try {
          // Con el dibujo y la voz completos en la mano: así no se queda callada ni trabada a la mitad.
          const [sounds] = await Promise.all([ready, drawing]);
          if (!active) return;
          const heard = await say([bark, ...sounds.map((sound) => ({ source: Promise.resolve(sound) }))], true);
          window.clearTimeout(late);
          // Quien la tiene silenciada la lee.
          if (active && !begun.current) markGreeted(current);
          if (active) setPhase(heard || begun.current ? "leaving" : "written");
          if (heard) await prepare([...dayParts.map((part) => lineOf("hello", part)), lineOf("welcome", current.part, current.next)]).catch((error: unknown) => console.warn("No se pudo preparar el próximo saludo.", error));
          return;
        } catch (error) {
          if (!active) return;
          if (error instanceof DOMException && error.name === "NotAllowedError") {
            window.clearTimeout(late);
            lockVoice();
          } else {
            console.warn("No se pudo oír el saludo de Winky.", error);
            setShown(null);
            return;
          }
        }
      }
    }
    void attempt();
    return () => { active = false; window.clearTimeout(late); hush(); };
  }, [audible, hush, say, shown, staffId]);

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

  if (!shown || phase === "loading") return null;
  return (
    <aside className={`greeting${phase === "leaving" ? " is-leaving" : ""}`} role="status">
      <i className={`winky-enter is-${shown.turn % 4}`}><WinkyFigure className="greeting-winky" talking={talking} /></i>
      <span className="greeting-text" lang={shown.language}><strong>{shown.hello}</strong><small>{shown.welcome}</small></span>
      {muted && <button type="button" onClick={() => { toggleMuted(); setPhase("loading"); setShown({ ...shown }); }}>{translate(shown.language, "Activar la voz de Winky")}</button>}
    </aside>
  );
}
