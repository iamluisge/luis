"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { Arrival } from "@/lib/winky-arrivals";
import { barkFile, barkUrl, listenForTouch, voiceTurn, whenAudible, winkyPlayer } from "@/lib/winky-audio";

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

  const hush = useCallback(() => {
    if (turnRef.current === voiceTurn.current) {
      voiceTurn.current += 1;
      winkyPlayer().pause();
      voiceTurn.release?.();
    }
    setTalking(false);
  }, []);

  useEffect(() => listenForTouch(), []);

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
    if (mutedRef.current) return false;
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
        const url = bark ? barkUrl() : blob ? URL.createObjectURL(new Blob([blob], { type: "audio/mpeg" })) : source as string;
        try {
          audio.src = url;
          audio.defaultPlaybackRate = audio.playbackRate = bark || sound || blob?.type.includes("natural") ? 1 : speechRate;
          await audio.play();
          setTalking(true);
          await new Promise<void>((done) => { voiceTurn.release = done; audio.onended = audio.onpause = audio.onerror = () => done(); });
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
  const audible = useCallback(() => mutedRef.current ? Promise.resolve() : whenAudible(), []);

  return { muted, toggleMuted, talking, say, hush, audible };
}

export const bark = { bark: true, source: barkFile };
/** El motor, el caballo, el gallo…: suena mientras llega, antes del mensaje. */
const arrivalSound = (arrival: Arrival) => ({ sound: true, source: `/winky/sonidos/${arrival}.wav` });

/** Hace el sonido de su llegada. Si no se puede oír, el mensaje sale igual; sin permiso del navegador, avisa para intentarlo de nuevo. */
export async function soundArrival(say: (parts: { sound?: boolean; source: string }[]) => Promise<boolean>, arrival: Arrival) {
  try {
    await say([arrivalSound(arrival)]);
  } catch (error) {
    if (error instanceof DOMException && error.name === "NotAllowedError") throw error;
    console.warn("No se pudo oír la llegada de Winky.", error);
  }
}

export async function fetchVoice(body: Record<string, unknown>, token?: string) {
  const response = await fetch("/api/winky/voz", {
    method: "POST",
    headers: { "Content-Type": "application/json", ...(token && { Authorization: `Bearer ${token}` }) },
    signal: AbortSignal.timeout(25_000),
    body: JSON.stringify(body),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response.blob();
}
