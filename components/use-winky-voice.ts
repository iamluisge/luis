"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chosenLanguage } from "@/lib/language";
import { arrivalMs, type Arrival } from "@/lib/winky-arrivals";
import { afterGreeting, drawingReady, wait, whenVisible } from "@/lib/winky-turn";
import { barkFile, barkUrl, listenForTouch, lockVoice, voiceTurn, whenAudible, winkyPlayer } from "@/lib/winky-audio";

const mutedKey = "winkel-winky-muda";
const mutedChanged = "winkel-winky-muda-cambio";
/** La voz de reserva se reproduce más rápido y más aguda: así suena a caricatura. La elegida ya viene «natural». */
const speechRate = 1.4;
/** Avisa a la voz de bienvenida de que Winky va a hablar, para que no suenen a la vez. */
export const winkyTalks = "winkel-winky-habla";

type Source = string | Promise<Blob>;

/** Winky ladra y habla. Solo el cliente puede silenciarla, y se recuerda: con el personal (`canMute` en falso) habla siempre. */
export function useWinkyVoice(canMute = false) {
  const [muted, setMuted] = useState(false);
  const [talking, setTalking] = useState(false);
  const mutedRef = useRef(false);
  /** Su turno: el reproductor es uno solo, y quien habla después le quita la palabra a quien hablaba antes. */
  const turnRef = useRef(-1);
  /** Si ya se cerró, no habla: se oiría sin verse. */
  const openRef = useRef(false);

  const hush = useCallback(() => {
    if (turnRef.current === voiceTurn.current) {
      voiceTurn.current += 1;
      winkyPlayer().pause();
      voiceTurn.release?.();
    }
    setTalking(false);
  }, []);

  useEffect(() => {
    openRef.current = true;
    listenForTouch();
    return () => { openRef.current = false; };
  }, []);

  useEffect(() => {
    const read = () => {
      mutedRef.current = canMute && window.localStorage.getItem(mutedKey) === "si";
      setMuted(mutedRef.current);
      if (mutedRef.current) hush();
    };
    read();
    // El botón puede estar en otra parte de la página, o en otra pestaña.
    for (const event of [mutedChanged, "storage"]) window.addEventListener(event, read);
    return () => {
      for (const event of [mutedChanged, "storage"]) window.removeEventListener(event, read);
      hush();
    };
  }, [canMute, hush]);

  const toggleMuted = useCallback(() => {
    window.localStorage.setItem(mutedKey, mutedRef.current ? "no" : "si");
    window.dispatchEvent(new Event(mutedChanged));
  }, []);

  /** Dice cada parte, una detrás de otra. Devuelve si se pudo oír completa. "greeting": es la propia bienvenida. */
  const say = useCallback(async (parts: { bark?: boolean; /** Un sonido ya listo, a su velocidad. */ sound?: boolean; source: Source }[], greeting = false) => {
    hush();
    if (mutedRef.current || !openRef.current) return false;
    const audio = winkyPlayer();
    const turn = voiceTurn.current += 1;
    turnRef.current = turn;
    audio.pause();
    voiceTurn.release?.();
    if (!greeting) window.dispatchEvent(new Event(winkyTalks));
    try {
      for (const { bark, sound, source } of parts) {
        const blob = typeof source === "string" ? null : await source;
        if (turn !== voiceTurn.current) return false;
        const url = bark ? barkUrl() : blob ? URL.createObjectURL(sound ? blob : new Blob([blob], { type: "audio/mpeg" })) : source as string;
        try {
          audio.src = url;
          audio.defaultPlaybackRate = audio.playbackRate = bark || sound || blob?.type.includes("natural") ? 1 : speechRate;
          await audio.play();
          setTalking(true);
          await new Promise<void>((done) => {
            voiceTurn.release = done;
            audio.onended = audio.onerror = () => done();
            // El teléfono avisa tarde de la pausa anterior, o la para él mismo por una notificación: eso no es terminar.
            let resumed = 0;
            audio.onpause = () => {
              if (turn !== voiceTurn.current || audio.ended) return done();
              if (!audio.paused) return;
              if ((resumed += 1) > 3) return done();
              void whenVisible().then(() => { if (turn === voiceTurn.current) audio.play().catch(() => done()); });
            };
          });
        } finally {
          if (blob) URL.revokeObjectURL(url);
        }
        if (turn !== voiceTurn.current) return false;
      }
      return true;
    } finally {
      if (turn === turnRef.current) setTalking(false);
    }
  }, [hush]);

  /** Cuándo se podrá oír. Si el cliente la silenció, no hay nada que esperar. */
  const audible = useCallback(() => mutedRef.current ? Promise.resolve() : whenVisible().then(whenAudible), []);

  return { muted, toggleMuted, talking, say, hush, audible };
}

export const bark = { bark: true, source: barkFile };
/** El motor, el caballo, el gallo…, y sus dibujos: se bajan antes para que empiecen juntos. */
/** En estas llega gritando o pregonando: su sonido va en el idioma de quien la oye. */
const spokenArrivals: Arrival[] = ["corre", "marchanta", "paila", "palito", "chatarra", "tiempo"];
async function loadArrival(arrival: Arrival) {
  const language = chosenLanguage();
  const drawings = { corre: ["corriendo"], gallo: ["cansada", "gallo"] }[arrival as string] ?? [arrival];
  const [sound] = await Promise.all([
    fetch(`/winky/sonidos/${arrival}${language !== "es" && spokenArrivals.includes(arrival) ? `-${language}` : ""}.wav`).then((response) => response.ok ? response.blob() : null),
    ...drawings.map((name) => { const image = new Image(); image.src = `/winky/${name}.webp`; return image.decode(); }),
  ]);
  return sound;
}

/**
 * Winky llega: espera a que pase la bienvenida, y entonces sale el dibujo (`show`) con su sonido a la vez.
 * Termina cuando llegó al centro; lo que diga después corta el sonido. Si aún no se puede oír nada, llega callada.
 */
export async function arrive({ arrival, active, audible, say, show }: { arrival: Arrival; active: () => boolean; audible: () => Promise<void>; say: (parts: { sound?: boolean; source: Promise<Blob> }[]) => Promise<boolean>; show: () => void }) {
  const loading = loadArrival(arrival).catch((error: unknown) => { console.warn("No se pudo preparar la llegada de Winky.", error); return null; });
  await Promise.all([afterGreeting(active), drawingReady()]);
  await whenVisible();
  // Con una pregunta abierta espera: si no, le quedaría encima y no se podría contestar. La de por qué no trabaja no espera.
  while (arrival !== "policia" && active() && document.querySelector(".staff-dialog")) await wait(500);
  if (!active()) return;
  const [sound, canHear] = await Promise.all([Promise.race([loading, wait(5000).then(() => null)]), Promise.race([audible().then(() => true), wait(600).then(() => false)])]);
  if (!active()) return;
  show();
  if (sound && canHear) say([{ sound: true, source: Promise.resolve(sound) }]).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "NotAllowedError") lockVoice();
    else console.warn("No se pudo oír la llegada de Winky.", error);
  });
  await wait(arrivalMs(arrival));
}

/** Una conexión floja, casi siempre la del teléfono, se intenta dos veces antes de dejarla solo por escrito. */
export function fetchVoice(body: Record<string, unknown>, token?: string) {
  return askVoice(body, token).catch(() => wait(800).then(() => askVoice(body, token)));
}

async function askVoice(body: Record<string, unknown>, token?: string) {
  const response = await fetch("/api/winky/voz", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}
