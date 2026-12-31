"use client";

import Image from "next/image";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState } from "react";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import { fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import { reportBackground } from "@/lib/background-error";
import { clock, dayMarks, hoursText, type DayMark, type StoreNetwork } from "@/lib/attendance";
import { beep } from "@/lib/beep";
import { chosenLanguage } from "@/lib/language";
import { prepareFaceReader } from "@/lib/face-reader";
import { deviceId, signWithDevice } from "@/lib/store-device";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { wait } from "@/lib/winky-turn";

type Status = "remote" | "loading" | "ready" | "forbidden" | "faceless" | "away" | "unset" | "unavailable";
type Result = { good: boolean; text: string; /** Qué se marcó. */ mark?: string; over?: number; detail?: string; /** Qué tan lejos quedó del rostro registrado, para saber por qué falló. */ measured?: string; photo?: string; /** Ya terminó: va camino a Inicio. */ leaving?: boolean };
const home = "/admin";

async function askServer(device: string) {
  const response = await fetch(`/api/attendance?device=${encodeURIComponent(device)}`, { cache: "no-store" });
  if (!response.ok) throw new Error("El servidor no respondió.");
  return await response.json() as { now: number; name: string | null; network: StoreNetwork };
}

/** La cuenta abierta en este teléfono o computadora, si es de alguien que marca asistencia. */
async function myAccount() {
  const supabase = getSupabaseBrowserClient();
  const session = (await supabase?.auth.getSession())?.data.session;
  if (!supabase || !session) return null;
  const { data, error } = await supabase.rpc("my_attendance");
  if (error) throw error;
  const { works, has_face, remote } = data as { works: boolean; has_face: boolean; remote?: number | null };
  return works ? { token: session.access_token, hasFace: has_face, remote: Boolean(remote) } : null;
}

/** En el dispositivo de todos: si quien marcó es quien tiene la sesión abierta, también entra a Inicio. */
async function isMySession(name: string | undefined) {
  const supabase = getSupabaseBrowserClient();
  const session = (await supabase?.auth.getSession())?.data.session;
  if (!supabase || !session || !name) return false;
  const { data, error } = await supabase.from("profiles").select("full_name").eq("id", session.user.id).maybeSingle<{ full_name: string | null }>();
  if (error) console.warn("No se pudo saber de quién es la sesión.", error);
  return data?.full_name === name;
}

/** La pestaña donde marca el personal, solo con el Wi-Fi de la tienda: cada quien desde su cuenta, o todos en un dispositivo que autorizó el administrador principal. */
export default function PunchClock() {
  const [status, setStatus] = useState<Status>("loading");
  const [name, setName] = useState("");
  /** Marca con su propia cuenta y no con la firma del dispositivo. */
  const [own, setOwn] = useState(false);
  const [time, setTime] = useState("");
  const [marking, setMarking] = useState(false);
  const [sending, setSending] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const sound = useRef<AudioContext | null>(null);
  // La hora del servidor cuando se abrió la cámara, para no preguntarla otra vez al final.
  const server = useRef<Promise<number> | null>(null);
  const [result, setResult] = useState<Result | null>(null);
  const router = useRouter();
  const { say } = useWinkyVoice();
  /** Lo que dirá si sale bien y si no, listo desde que se abre la cámara: suena al momento, y también si se cae la conexión. */
  const voices = useRef<Record<"good" | "bad", Promise<Blob>> | null>(null);

  const check = useCallback(async () => {
    setStatus("loading");
    try {
      const device = await deviceId();
      const answer = await askServer(device);
      const account = answer.name ? null : await myAccount();
      setName(answer.name ?? "");
      setOwn(Boolean(account));
      setStatus(account?.remote ? "remote" : !answer.name && !account ? "forbidden" : answer.network === "unset" ? "unset" : answer.network === "other" ? "away" : account && !account.hasFace ? "faceless" : "ready");
    } catch (error) {
      reportBackground("No se pudo comprobar este dispositivo.", error);
      setStatus("unavailable");
    }
  }, []);

  useEffect(() => void check(), [check]);

  // El lector se prepara al abrir la pestaña y se queda listo para todos.
  useEffect(() => {
    if (status !== "ready") return;
    prepareFaceReader().catch((error) => console.warn("El lector de rostros se preparará al marcar.", error)).finally(() => setPreparing(false));
  }, [status]);

  useEffect(() => {
    const tick = () => setTime(clock(new Date().toISOString()));
    tick();
    const timer = window.setInterval(tick, 5_000);
    return () => window.clearInterval(timer);
  }, []);

  // El aviso se quita solo para la siguiente persona.
  useEffect(() => {
    if (!result || result.leaving) return;
    const timer = window.setTimeout(() => setResult(null), result.good ? 7_000 : 20_000);
    return () => window.clearTimeout(timer);
  }, [result]);

  function start() {
    setResult(null);
    sound.current ??= new AudioContext();
    const opened = performance.now();
    server.current = deviceId().then(askServer).then(({ now }) => now - opened);
    server.current.catch(() => {});
    const prepare = (punched: "good" | "bad") => {
      const voice = fetchVoice({ punched, language: chosenLanguage() });
      voice.catch((error) => console.warn("No se pudo preparar la voz.", error));
      return voice;
    };
    voices.current = { good: prepare("good"), bad: prepare("bad") };
    setMarking(true);
  }

  function show(next: Result) {
    if (sound.current) beep(sound.current, next.good);
    setResult(next);
    // Si ya estaba marcada no es un error: no se dice nada.
    const said = voices.current && (next.good || !next.leaving) ? say([{ source: voices.current[next.good ? "good" : "bad"] }]).catch((error) => console.warn("No se pudo oír el registro.", error)) : null;
    // Desde su cuenta ya terminó: entra a Inicio cuando acaba de oírlo. En el dispositivo de todos, le toca al siguiente.
    if (next.leaving) void Promise.all([wait(3_400), Promise.race([said, wait(7_000)])]).then(() => router.replace(home));
  }

  async function mark(capture: FaceCapture) {
    setMarking(false);
    setSending(true);
    try {
      const device = await deviceId();
      const offset = await (server.current ?? askServer(device).then(({ now }) => now - performance.now()));
      const payload = JSON.stringify({ at: Math.round(offset + performance.now()), device, descriptor: capture.descriptor, photo: capture.photo });
      const token = own && (await getSupabaseBrowserClient()?.auth.getSession())?.data.session?.access_token;
      const response = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
        body: JSON.stringify(own ? { payload } : { payload, signature: await signWithDevice(payload) }),
      });
      const answer = await response.json().catch(() => null) as { name?: string; kind?: DayMark; over?: number; at?: string; error?: string; already?: boolean; measured?: string } | null;
      if (response.ok && answer?.at && answer.kind) {
        const at = clock(answer.at);
        const { kind, name: person, over = 0 } = answer;
        const greeting = { came: `¡Hola, ${person}!`, lunch_out: `¡Buen provecho, ${person}!`, lunch_in: `¡Qué bueno que volviste, ${person}!`, left: `¡Hasta luego, ${person}!` }[kind];
        show({ good: true, photo: capture.photo, detail: at, text: greeting, mark: dayMarks[kind], over, leaving: own || await isMySession(person) });
      } else show({ good: false, text: answer?.error ?? "No se pudo marcar. Inténtalo otra vez.", leaving: own && answer?.already, measured: answer?.measured });
      if (response.status === 403) void check();
    } catch (error) {
      console.error("No se pudo marcar la asistencia.", error);
      show({ good: false, text: "No hay conexión. Inténtalo otra vez." });
    }
    setSending(false);
  }

  return (
    <main className="staff-gate punch-clock">
      <Image className="staff-logo" src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} priority />
      {status === "loading" && <p>Comprobando tu conexión…</p>}
      {status === "unavailable" && <><strong>No se pudo comprobar tu conexión.</strong><button className="staff-button" type="button" onClick={() => void check()}>Reintentar</button></>}
      {status === "forbidden" && <><strong>Entra con tu usuario para marcar.</strong><p>Aquí marcan su asistencia las vendedoras, los empacadores y los administradores.</p><Link className="staff-button" href="/admin/asistencia">Entrar con mi usuario</Link></>}
      {status === "remote" && <><strong>Trabajas en remoto: no tienes que marcar.</strong><p>Tu tiempo se cuenta solo desde que entras con tu usuario.</p><Link className="staff-button" href="/admin">Entrar a trabajar</Link></>}
      {status === "away" && <><strong>No estás en el Wi-Fi de la tienda.</strong><p>La asistencia solo se marca con el Wi-Fi de la tienda. Conéctate a él, apaga los datos móviles y pulsa Reintentar.</p><button className="staff-button" type="button" onClick={() => void check()}>Reintentar</button></>}
      {status === "unset" && <><strong>Todavía no se puede marcar.</strong><p>Falta que el administrador principal guarde el Wi-Fi de la tienda en Nómina &gt; Asistencia.</p><button className="staff-button" type="button" onClick={() => void check()}>Reintentar</button></>}
      {status === "faceless" && <><strong>Tu rostro todavía no está registrado.</strong><p>Lo registra el administrador principal en Empleados. Después podrás marcar aquí.</p></>}
      {status === "ready" && (
        <>
          <p className="punch-time">{time}</p>
          {marking
            ? <><FaceCamera onCapture={(capture) => void mark(capture)} onProblem={(text) => { setMarking(false); show({ good: false, text }); }} /><button className="staff-button is-light" type="button" onClick={() => setMarking(false)}>Volver</button></>
            : sending ? <p className="punch-wait" role="status">Guardando…</p>
            : (
              <>
                {result && (result.good ? (
                  <div className="punch-done" role="alert">
                    <div className="punch-done-face">
                      {result.photo && <Image src={result.photo} alt="" width={150} height={150} unoptimized />}
                      <svg className="punch-done-ring" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="94" /></svg>
                      <svg className="punch-done-check" viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg>
                    </div>
                    <strong>Registro exitoso</strong>
                    <p>{result.text}</p>
                    <div className="punch-done-mark"><span>{result.mark}</span><b>{result.detail}</b></div>
                    {Boolean(result.over) && <p className="punch-done-over">Te pasaste {hoursText(result.over!)} del almuerzo</p>}
                    {result.leaving && <small>Entrando a Inicio…</small>}
                  </div>
                ) : (
                  <div className={`punch-done ${result.leaving ? "is-known" : "is-bad"}`} role="alert">
                    <div className="punch-done-face">
                      <svg className="punch-done-ring" viewBox="0 0 200 200" aria-hidden="true"><circle cx="100" cy="100" r="94" /></svg>
                      <svg className="punch-done-sign" viewBox="0 0 24 24" aria-hidden="true"><path d={result.leaving ? "m5 12.5 4.5 4.5L19 7.5" : "M6 6l12 12M18 6 6 18"} /></svg>
                    </div>
                    <strong>{result.leaving ? "Ya estabas registrado" : "No se registró tu asistencia"}</strong>
                    <p>{result.text}</p>
                    {result.measured && <small translate="no">{result.measured}</small>}
                    {result.leaving && <small>Entrando a Inicio…</small>}
                  </div>
                ))}
                {!result?.leaving && <><button className="staff-button" type="button" onClick={start}>{result && !result.good ? "Intentar otra vez" : "Registrar mi asistencia"}</button>
                <ol className="punch-steps">{Object.values(dayMarks).map((step) => <li key={step}>{step}</li>)}</ol>
                {preparing && <small>Preparando el lector de rostros…</small>}</>}
              </>
            )}
          <small>{name}</small>
        </>
      )}
    </main>
  );
}
