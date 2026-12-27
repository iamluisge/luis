"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { currentDayPart, firstNameOf, helloOf, welcomeText, type DayPart } from "@/lib/greeting";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const greetedKey = "winkel-saludo";
const mutedKey = "winkel-saludo-sin-voz";
const visibleMs = 9000;
const storeDay = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());

/** Cada saludo se pide una sola vez y se guarda en el dispositivo: después suena al instante. */
async function loadVoice(token: string, part: DayPart, hello: string) {
  const store = await window.caches?.open("winkel-voz").catch(() => undefined);
  const key = `/voz/${encodeURIComponent(hello)}`;
  const saved = await store?.match(key);
  if (saved) return saved.blob();
  const response = await fetch("/api/staff-greeting", {
    method: "POST",
    headers: { Authorization: `Bearer ${token}`, "Content-Type": "application/json" },
    body: JSON.stringify({ part }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  await store?.put(key, response.clone()).catch((error: unknown) => console.warn("No se pudo guardar la voz del saludo.", error));
  return response.blob();
}

/** La voz del propio dispositivo, por si no hay la otra. */
function deviceVoice(text: string) {
  const speech = window.speechSynthesis;
  const voices = speech?.getVoices().filter((voice) => voice.lang.startsWith("es")) ?? [];
  const voice = voices.find(({ name }) => /ramona|dalia|sabina|elvira|helena|laura|paulina|m[oó]nica|paloma|marisol|google español/i.test(name));
  // Sin una voz femenina en español es mejor el saludo escrito.
  if (!voice) return null;
  const line = new SpeechSynthesisUtterance(text);
  line.voice = voice;
  line.lang = voice.lang;
  return { line, speech };
}

/** Saluda al personal, por escrito y con voz, al iniciar sesión y la primera vez que abre el sistema cada día. */
export default function StaffGreeting({ staffId, fullName }: { staffId: string; fullName: string }) {
  const [hello, setHello] = useState("");
  const [muted, setMuted] = useState(false);
  const [speaking, setSpeaking] = useState(false);
  const stopRef = useRef<() => void>(() => {});

  const speak = useCallback(async (token: string, part: DayPart, text: string) => {
    let stopped = false;
    let audio: HTMLAudioElement | null = null;
    let url = "";
    let play: () => Promise<void> | void = () => {};
    // El navegador puede callar la voz hasta que la persona toque la pantalla: suena en el primer toque.
    const unlock = () => { forget(); void Promise.resolve(play()).catch((error: unknown) => console.warn("No se pudo oír el saludo.", error)); };
    const forget = () => { for (const event of ["pointerup", "keydown"]) window.removeEventListener(event, unlock); };
    const finish = () => { setSpeaking(false); if (url) URL.revokeObjectURL(url); url = ""; };
    stopRef.current = () => { stopped = true; forget(); audio?.pause(); window.speechSynthesis?.cancel(); finish(); };
    try {
      const voice = await loadVoice(token, part, text);
      if (stopped) return;
      url = URL.createObjectURL(voice);
      audio = new Audio(url);
      audio.onplaying = () => setSpeaking(true);
      audio.onended = finish;
      play = () => audio!.play();
    } catch (error) {
      console.warn("El saludo usa la voz del dispositivo.", error);
      const device = stopped ? null : deviceVoice(`${text} ${welcomeText}`);
      if (!device) return;
      device.line.onstart = () => setSpeaking(true);
      device.line.onend = finish;
      play = () => device.speech.speak(device.line);
    }
    try {
      await play();
    } catch (error) {
      if (stopped) return;
      if (!(error instanceof DOMException) || error.name !== "NotAllowedError") throw error;
      for (const event of ["pointerup", "keydown"]) window.addEventListener(event, unlock);
    }
  }, []);

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.auth.getSession().then(({ data }) => {
      const session = data.session;
      const visit = `${staffId}|${storeDay()}|${session?.user.last_sign_in_at ?? ""}`;
      if (!active || !session || window.localStorage.getItem(greetedKey) === visit) return;
      window.localStorage.setItem(greetedKey, visit);
      const part = currentDayPart();
      const text = helloOf(part, firstNameOf(fullName));
      const silent = window.localStorage.getItem(mutedKey) === "1";
      setMuted(silent);
      setHello(text);
      if (!silent) void speak(session.access_token, part, text).catch((error: unknown) => console.warn("No se pudo oír el saludo.", error));
    });
    return () => { active = false; };
  }, [fullName, speak, staffId]);

  // Se va solo, pero nunca a mitad de la voz.
  useEffect(() => {
    if (!hello || speaking) return;
    const timer = window.setTimeout(() => { stopRef.current(); setHello(""); }, visibleMs);
    return () => window.clearTimeout(timer);
  }, [hello, speaking]);

  function toggleVoice() {
    if (muted) window.localStorage.removeItem(mutedKey);
    else { window.localStorage.setItem(mutedKey, "1"); stopRef.current(); }
    setMuted(!muted);
  }

  if (!hello) return null;
  return (
    <aside className="staff-greeting" role="status">
      <span className={`greeting-seal${speaking ? " is-speaking" : ""}`}><Image src="/winkel-sello.png" alt="" width={52} height={52} /></span>
      <span className="greeting-text"><strong>{hello}</strong><small>{welcomeText}</small></span>
      <button type="button" aria-label={muted ? "Activar la voz del saludo" : "Quitar la voz del saludo"} title={muted ? "Activar la voz del saludo" : "Quitar la voz del saludo"} onClick={toggleVoice}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d={muted ? "M4 9v6h4l5 4V5L8 9ZM17 9.5l5 5M22 9.5l-5 5" : "M4 9v6h4l5 4V5L8 9ZM16.5 9a4 4 0 0 1 0 6M19 6.5a8 8 0 0 1 0 11"} /></svg>
      </button>
      <button type="button" aria-label="Cerrar el saludo" onClick={() => { stopRef.current(); setHello(""); }}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
    </aside>
  );
}
