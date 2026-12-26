"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import { clock } from "@/lib/attendance";
import { deviceId, signWithDevice } from "@/lib/store-device";

type Status = "loading" | "ready" | "forbidden" | "unavailable";
type Result = { good: boolean; text: string };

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

  async function mark(capture: FaceCapture) {
    setMarking(false);
    setSending(true);
    try {
      const device = await deviceId();
      const { now } = await askServer(device);
      const payload = JSON.stringify({ at: now, device, descriptor: capture.descriptor, photo: capture.photo });
      const response = await fetch("/api/attendance", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ payload, signature: await signWithDevice(payload) }),
      });
      const answer = await response.json().catch(() => null) as { name?: string; kind?: string; at?: string; error?: string } | null;
      if (response.ok && answer?.at) {
        const at = clock(answer.at);
        setResult({ good: true, text: answer.kind === "came" ? `¡Hola, ${answer.name}! Llegada: ${at}` : answer.kind === "left" ? `¡Hasta luego, ${answer.name}! Salida: ${at}` : `${answer.name}, regreso: ${at}` });
      } else setResult({ good: false, text: answer?.error ?? "No se pudo marcar. Inténtalo otra vez." });
      if (response.status === 403) void check();
    } catch (error) {
      console.error("No se pudo marcar la asistencia.", error);
      setResult({ good: false, text: "No hay conexión. Inténtalo otra vez." });
    }
    setSending(false);
  }

  return (
    <main className="staff-gate punch-clock">
      <Image className="staff-logo" src="/winkel-logo.png" alt="Winkel" width={875} height={575} priority />
      {status === "loading" && <p>Comprobando este dispositivo…</p>}
      {status === "unavailable" && <><strong>No se pudo comprobar este dispositivo.</strong><button className="staff-button" type="button" onClick={() => void check()}>Reintentar</button></>}
      {status === "forbidden" && <><strong>Este dispositivo no está autorizado para marcar.</strong><p>El administrador principal puede autorizarlo entrando aquí con su usuario, en Nómina &gt; Asistencia.</p></>}
      {status === "ready" && (
        <>
          <p className="punch-time">{time}</p>
          {marking
            ? <><FaceCamera onCapture={(capture) => void mark(capture)} /><button className="staff-button is-light" type="button" onClick={() => setMarking(false)}>Volver</button></>
            : <button className="staff-button" type="button" disabled={sending} onClick={() => { setResult(null); setMarking(true); }}>{sending ? "Marcando…" : "Marcar llegada o salida"}</button>}
          {result && <p className={`scan-result ${result.good ? "is-good" : "is-bad"}`} role="alert">{result.text}</p>}
          <small>{name}</small>
        </>
      )}
    </main>
  );
}
