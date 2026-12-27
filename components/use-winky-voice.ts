"use client";

import { useCallback, useEffect, useRef, useState } from "react";

const mutedKey = "winkel-winky-muda";
const mutedChanged = "winkel-winky-muda-cambio";
/** La voz de reserva se reproduce más rápido y más aguda: así suena a caricatura. La elegida ya viene «natural». */
const speechRate = 1.4;
const barkRate = 1.9;
/** Después de este segundo la grabación del ladrido es puro silencio. */
const barkEnds = 1.9;
/** Avisa a la voz de bienvenida de que Winky va a hablar, para que no suenen a la vez. */
export const winkyTalks = "winkel-winky-habla";

type Source = string | Promise<Blob>;

/** Winky ladra y habla. Solo el cliente puede silenciarla, y se recuerda: con el personal (`canMute` en falso) habla siempre. */
export function useWinkyVoice(canMute = false) {
  const [muted, setMuted] = useState(false);
  const [talking, setTalking] = useState(false);
  const mutedRef = useRef(false);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  /** Cada vez que habla de nuevo, o se calla, lo anterior deja de contar. */
  const turnRef = useRef(0);

  const hush = useCallback(() => {
    turnRef.current += 1;
    audioRef.current?.pause();
    setTalking(false);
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
      turnRef.current += 1;
      audioRef.current?.pause();
    };
  }, [canMute, hush]);

  const toggleMuted = useCallback(() => {
    window.localStorage.setItem(mutedKey, mutedRef.current ? "no" : "si");
    window.dispatchEvent(new Event(mutedChanged));
  }, []);

  /** Dice cada parte, una detrás de otra. Devuelve si se pudo oír completa. "greeting": es la propia bienvenida. */
  const say = useCallback(async (parts: { bark?: boolean; source: Source }[], greeting = false) => {
    hush();
    if (mutedRef.current) return false;
    const turn = turnRef.current;
    if (!greeting) window.dispatchEvent(new Event(winkyTalks));
    // Siempre el mismo reproductor: el teléfono solo deja sonar el que se abrió con un toque.
    const audio = audioRef.current ??= new Audio();
    audio.preservesPitch = false;
    // Los iPhone de antes lo llaman de otra forma.
    Object.assign(audio, { webkitPreservesPitch: false });
    try {
      for (const { bark, source } of parts) {
        const blob = typeof source === "string" ? null : await source;
        if (turn !== turnRef.current) return false;
        const url = blob ? URL.createObjectURL(new Blob([blob], { type: "audio/mpeg" })) : source as string;
        try {
          audio.src = url;
          audio.defaultPlaybackRate = audio.playbackRate = bark ? barkRate : blob?.type.includes("natural") ? 1 : speechRate;
          await audio.play();
          setTalking(true);
          await new Promise<void>((done) => { audio.onended = audio.onpause = audio.onerror = () => done(); if (bark) window.setTimeout(done, barkEnds / barkRate * 1000); });
        } finally {
          if (blob) URL.revokeObjectURL(url);
        }
        if (turn !== turnRef.current) return false;
      }
      return true;
    } finally {
      if (turn === turnRef.current) setTalking(false);
    }
  }, [hush]);

  return { muted, toggleMuted, talking, say, hush };
}

export const bark = { bark: true, source: "/winky/ladrido.mp3" };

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
