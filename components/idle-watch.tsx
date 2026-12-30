"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import WinkyStage from "@/components/winky-stage";
import { arrive, bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import IdleSign, { type Owed } from "@/components/idle-sign";
import { RemoteAway, RemoteSign, type Away, type ShortDay } from "@/components/remote-sign";
import type { RemoteToday } from "@/components/remote-clock";
import { useDrafting } from "@/components/use-drafting";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { lockVoice } from "@/lib/winky-audio";
import { chosenLanguage, useLanguage } from "@/lib/language";
import { policeText } from "@/lib/winky-voice";

const lookEveryMs = 20_000;
/** Cada cuánto dice que tiene el sistema abierto, aunque esté en otra pestaña. */
const hereEveryMs = 45_000;
const graceSeconds = 60;
/** Si no se puede oír, la pregunta empieza a contar igual. */
const mutedMs = 20_000;
export const reasons = ["Preparando un pedido", "Atendiendo a una cliente", "Organizando mercancía", "Recibiendo mercancía"];

/** "today", "days" y "away" solo le llegan a quien trabaja remoto. */
type Check = { expired?: true; sign?: Owed; due?: true; id?: string; waited?: number; today?: { seconds: number; needed: number; debt?: number }; days?: ShortDay[]; away?: Away; /** Un administrador lo puso fuera de la computadora: se cierra la sesión, y al volver a entrar Winky sigue. */ errand?: object } | null;
/** "opened": cuándo salió la pregunta en el reloj de esta página, que no cambia si alguien mueve la hora. */
type Question = { id: string; opened: number };

const clockText = (seconds: number) => `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, "0")}`;

/** Cinco minutos sin trabajar en el sistema: Winky llega de policía y pregunta qué pasa. Sin respuesta en un minuto se cierra la sesión; al volver a entrar, firma el tiempo que se le descuenta. Qué es trabajar lo decide la base de datos por lo que se guarda: mover el mouse no cuenta. */
export default function IdleWatch({ onAsking, onExpire, onToday }: { onAsking: (asking: boolean) => void; onExpire: (paused?: boolean) => Promise<void>; onToday: (today: RemoteToday | null) => void }) {
  const [remote, setRemote] = useState(false);
  const [days, setDays] = useState<ShortDay[]>([]);
  const [away, setAway] = useState<Away | null>(null);
  const [owed, setOwed] = useState<Owed | null>(null);
  const [turn, setTurn] = useState(0);
  const [shown, setShown] = useState(false);
  const [heard, setHeard] = useState(false);
  const [question, setQuestion] = useState<Question | null>(null);
  const [now, setNow] = useState(0);
  const [answer, setAnswer] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const language = useLanguage();
  const { talking, say, hush, audible } = useWinkyVoice();
  const asking = useRef(false);
  useDrafting();

  const finish = useCallback(() => {
    asking.current = false;
    setTurn(0);
    setShown(false);
    setHeard(false);
    setQuestion(null);
    setAnswer("");
    setErrorMessage("");
    onAsking(false);
  }, [onAsking]);

  useEffect(() => {
    const here = async () => {
      const { error } = await getSupabaseBrowserClient()!.rpc("staff_here", { p_here: true });
      if (error) console.warn("No se pudo decir que está conectado.", error);
    };
    void here();
    const timer = window.setInterval(() => void here(), hereEveryMs);
    return () => window.clearInterval(timer);
  }, []);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    let checking = false;

    async function look() {
      if (checking || document.visibilityState !== "visible") return;
      checking = true;
      const { data, error } = await supabase!.rpc("staff_idle_check");
      checking = false;
      if (!active) return;
      if (error) return console.warn("No se pudo comprobar la actividad.", error);
      const check = data as Check;
      // Mientras Winky pregunta, solo importa si un administrador lo puso fuera de la computadora.
      if (asking.current && !(check?.expired && check.errand)) return;
      // Una pregunta sin contestar vuelve a salir aunque recargue la página.
      if (check?.expired) return void onExpire(Boolean(check.errand));
      setOwed((current) => current?.id === check?.sign?.id ? current : check?.sign ?? null);
      setRemote(Boolean(check?.today));
      onToday(check?.today ? { ...check.today, at: performance.now() } : null);
      setDays((current) => current.map(({ day }) => day).join() === (check?.days ?? []).map(({ day }) => day).join() ? current : check?.days ?? []);
      setAway((current) => current?.id === check?.away?.id ? current : check?.away ?? null);
      if (!check?.due) return;
      asking.current = true;
      onAsking(true);
      setTurn(Math.floor(Math.random() * 1000) + 1);
    }

    const timer = window.setInterval(() => void look(), lookEveryMs);
    const returned = () => void look();
    void look();
    document.addEventListener("visibilitychange", returned);
    return () => {
      active = false;
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [onAsking, onExpire, onToday]);

  // Llega con la sirena, y cuando termina de hablar salen las respuestas y empieza a correr el minuto.
  useEffect(() => {
    if (!turn) return;
    let active = true;
    let asked = false;
    let muted: number | undefined;
    async function ask() {
      if (asked || !active) return;
      asked = true;
      window.clearTimeout(muted);
      const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_idle_check", { p_ask: true });
      if (!active) return;
      const check = data as Check;
      if (error) console.error("No se pudo guardar la pregunta de Winky.", error);
      // Ya no hace falta: contestó en otro equipo, o llegó la hora de salir.
      if (check?.expired) return void onExpire(Boolean(check.errand));
      if (error || !check?.id) return finish();
      setHeard(true);
      setNow(performance.now());
      setQuestion({ id: check.id, opened: performance.now() - (check.waited ?? 0) * 1000 });
    }
    async function speak() {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const voice = fetchVoice({ police: true, turn, language: chosenLanguage() }, data.session?.access_token);
      voice.catch(() => {});
      await arrive({ arrival: "policia", active: () => active, audible, say, show: () => { setShown(true); muted = window.setTimeout(() => void ask(), mutedMs); } });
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
    speak().catch((error: unknown) => console.warn("No se pudo oír a Winky.", error)).finally(() => void ask());
    return () => { active = false; window.clearTimeout(muted); hush(); };
  }, [audible, finish, hush, onExpire, say, turn]);

  useEffect(() => {
    if (!question) return;
    const timer = window.setInterval(() => setNow(performance.now()), 1000);
    // Si contestó en otro equipo, o un administrador lo puso fuera de la computadora, aquí también se quita.
    const other = window.setInterval(() => void getSupabaseBrowserClient()!.rpc("staff_idle_check").then(({ data, error }) => {
      const check = data as Check;
      if (!error && check?.expired && check.errand) return void onExpire(true);
      if (!error && !check?.expired && check?.id !== question.id) finish();
    }), 10_000);
    return () => { window.clearInterval(timer); window.clearInterval(other); };
  }, [finish, onExpire, question]);

  const waited = question ? Math.max(0, Math.floor((now - question.opened) / 1000)) : 0;
  const late = question !== null && waited >= graceSeconds;
  useEffect(() => { if (late && !busy) void onExpire(); }, [busy, late, onExpire]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!question) return;
    if (answer.trim().length < 3) return setErrorMessage("Escribe qué estabas haciendo.");
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("staff_idle_answer", { p_id: question.id, p_answer: answer });
    setBusy(false);
    if (error) {
      if (error.message.includes("TOO_LATE")) return void onExpire();
      console.error("No se pudo guardar la respuesta.", error);
      return setErrorMessage("No se pudo enviar. Revisa tu conexión e inténtalo otra vez.");
    }
    finish();
  }

  if (!turn || !shown) {
    if (days.length > 0) return <RemoteSign key={days.map(({ day }) => day).join()} days={days} onSigned={() => setDays([])} />;
    if (away) return <RemoteAway key={away.id} away={away} onSeen={() => setAway(null)} />;
    return owed && <IdleSign key={owed.id} owed={owed} onSigned={() => setOwed(null)} />;
  }
  return (
    <WinkyStage key={turn} arrival="policia" talking={talking} patient done={heard && question !== null} title="🚨 ¿Qué está pasando?" text={policeText(turn, language)} color="#12338f"
      list={question && <p className={`idle-clock${waited > graceSeconds / 2 ? " is-late" : ""}`} role="timer">{late ? "Cerrando tu sesión…" : <>Tienes <strong>{clockText(graceSeconds - waited)}</strong> para contestar. {remote ? "Si no, se cierra tu sesión y ese tiempo no cuenta para completar tu horario, hasta que vuelvas a entrar." : "Si no, se cierra tu sesión y se descuenta de tu sueldo todo el tiempo sin trabajar, hasta que vuelvas a entrar."}</>}</p>}>
      <form className="idle-answer" onSubmit={(event) => void send(event)}>
        <div>{reasons.map((reason) => <button type="button" key={reason} aria-pressed={answer === reason} onClick={() => setAnswer(reason)}>{reason}</button>)}</div>
        <label>¿Qué estabas haciendo?<textarea required minLength={3} maxLength={300} rows={2} value={answer} onChange={(event) => setAnswer(event.target.value)} placeholder="Escríbelo aquí" /></label>
        {errorMessage && <p role="alert">{errorMessage}</p>}
        <button className="is-main" type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar respuesta"}</button>
      </form>
    </WinkyStage>
  );
}
