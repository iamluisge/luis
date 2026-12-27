"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import { clock, dayMarks, hoursText, type DayMark } from "@/lib/attendance";
import { beep } from "@/lib/beep";
import { prepareFaceReader } from "@/lib/face-reader";
import { deviceId, signWithDevice } from "@/lib/store-device";

type Status = "loading" | "ready" | "forbidden" | "unavailable";
type Result = { good: boolean; text: string; detail?: string; photo?: string };

async function askServer(device: string) {
  const response = await fetch(`/api/attendance?device=${encodeURIComponent(device)}`, { cache: "no-store" });
  if (!response.ok) throw new Error("El servidor no respondió.");
  return await response.json() as { now: number; name: string | null };
}

/** La pestaña donde marca el personal. No necesita una cuenta abierta: vale por el dispositivo que autorizó el administrador principal. */
export default function PunchClock() {
  const [status, setStatus] = useState<Status>("loading");
  const [name, setName] = useState("");
  const [time, setTime] = useState("");
  const [marking, setMarking] = useState(false);
  const [sending, setSending] = useState(false);
  const [preparing, setPreparing] = useState(true);
  const sound = useRef<AudioContext | null>(null);
  // La hora del servidor cuando se abrió la cámara, para no preguntarla otra vez al final.
  const server = useRef<Promise<number> | null>(null);
  const [result, setResult] = useState<Result | null>(null);

  const check = useCallback(async () => {
    setStatus("loading");
    try {
      const device = await deviceId();
      const answer = device ? await askServer(device) : null;
      setName(answer?.name ?? "");
      setStatus(answer?.name ? "ready" : "forbidden");
    } catch (error) {
      console.error("No se pudo comprobar este dispositivo.", error);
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
    if (!result) return;
    const timer = window.setTimeout(() => setResult(null), result.good ? 8_000 : 20_000);
    return () => window.clearTimeout(timer);
  }, [result]);

  function start() {
    setResult(null);
    sound.current ??= new AudioContext();
    const opened = performance.now();
    server.current = deviceId().then(askServer).then(({ now }) => now - opened);
    server.current.catch(() => {});
    setMarking(true);
  }

  function show(next: Result) {
    if (sound.current) beep(sound.current, next.good);
    setResult(next);
  }

  async function mark(capture: FaceCapture) {
    setMarking(false);
    setSending(true);
    try {
      const device = await deviceId();
      const offset = await (server.current ?? askServer(device).then(({ now }) => now - performance.now()));
      const payload = JSON.stringify({ at: Math.round(offset + performance.now()), device, descriptor: capture.descriptor, photo: capture.photo });
      const response = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, signature: await signWithDevice(payload) }),
      });
      const answer = await response.json().catch(() => null) as { name?: string; kind?: DayMark; over?: number; at?: string; error?: string } | null;
      if (response.ok && answer?.at && answer.kind) {
        const at = clock(answer.at);
        const { kind, name: person, over = 0 } = answer;
        const greeting = { came: `¡Hola, ${person}!`, lunch_out: `¡Buen provecho, ${person}!`, lunch_in: `¡Qué bueno que volviste, ${person}!`, left: `¡Hasta luego, ${person}!` }[kind];
        show({ good: true, photo: capture.photo, detail: at, text: `${greeting} ${dayMarks[kind]}${over > 0 ? `. Te pasaste ${hoursText(over)} del almuerzo` : ""}` });
      } else show({ good: false, text: answer?.error ?? "No se pudo marcar. Inténtalo otra vez." });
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
      {status === "loading" && <p>Comprobando este dispositivo…</p>}
      {status === "unavailable" && <><strong>No se pudo comprobar este dispositivo.</strong><button className="staff-button" type="button" onClick={() => void check()}>Reintentar</button></>}
      {status === "forbidden" && <><strong>Este dispositivo no está autorizado para marcar.</strong><p>El administrador principal puede autorizarlo entrando aquí con su usuario, en Nómina &gt; Asistencia.</p></>}
      {status === "ready" && (
        <>
          <p className="punch-time">{time}</p>
          {marking
            ? <><FaceCamera onCapture={(capture) => void mark(capture)} /><button className="staff-button is-light" type="button" onClick={() => setMarking(false)}>Volver</button></>
            : sending ? <p className="punch-wait" role="status">Guardando…</p>
            : (
              <>
                {result && (
                  <div className={`punch-result ${result.good ? "is-good" : "is-bad"}`} role="alert">
                    {result.photo && <Image src={result.photo} alt="" width={120} height={120} unoptimized />}
                    <strong>{result.good && "✓ "}{result.text}</strong>
                    {result.detail && <span>{result.detail}</span>}
                  </div>
                )}
                <button className="staff-button" type="button" onClick={start}>Registrar mi asistencia</button>
                <ol className="punch-steps">{Object.values(dayMarks).map((step) => <li key={step}>{step}</li>)}</ol>
                {preparing && <small>Preparando el lector de rostros…</small>}
              </>
            )}
          <small>{name}</small>
        </>
      )}
    </main>
  );
}
