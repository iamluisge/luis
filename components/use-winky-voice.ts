"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { chosenLanguage } from "@/lib/language";
import { arrivalMs, type Arrival } from "@/lib/winky-arrivals";
import { filmImage, hasFilm } from "@/lib/winky-films";
import { followVoice } from "@/lib/winky-lips";
import { refreshOff } from "@/lib/winky-off";
import { afterGreeting, breathMs, drawingReady, isOnStage, takeStage, wait, whenVisible } from "@/lib/winky-turn";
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
    void refreshOff();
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
        // Mientras espera su voz no está hablando: ni mueve la boca ni retiene los botones.
        const quiet = window.setTimeout(() => { if (turn === voiceTurn.current) setTalking(false); }, 200);
        const blob = await Promise.resolve(typeof source === "string" ? null : source).finally(() => window.clearTimeout(quiet));
        if (turn !== voiceTurn.current) return false;
        const url = bark ? barkUrl() : blob ? URL.createObjectURL(sound ? blob : new Blob([blob], { type: "audio/mpeg" })) : source as string;
        try {
          audio.src = url;
          audio.defaultPlaybackRate = audio.playbackRate = bark || sound || blob?.type.includes("natural") ? 1 : speechRate;
          void followVoice(audio, blob ?? url);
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

/** En la moto y con «Dame hombro» canta con su propia voz; si tarda o no está conectada, suena la grabación. */
async function sung(arrival: Arrival, language: string, recorded: () => Promise<Blob | null>) {
  const spare = recorded();
  spare.catch(() => {});
  const song = await Promise.race([askVoice({ song: arrival, language }).catch(() => null), wait(4000).then(() => null)]);
  return song ?? spare;
}

export const bark = { bark: true, source: barkFile };
/** Los navegadores guardan los sonidos por días: al cambiar una grabación sin cambiarle el nombre, hay que subir este número para que se oiga la nueva. */
const soundsVersion = 2;
/** Lo que dice al llegar, en el idioma de quien la oye, y sus dibujos: se bajan antes para que empiecen juntos. */
async function loadArrival(arrival: Arrival, keep: HTMLImageElement[] = [], recordedOnly = false, own?: string) {
  const language = chosenLanguage();
  const drawings = { corre: ["corriendo"], gallo: ["cansada", "gallo"], chancla: ["chancla", "suela"], margaret: ["margaret", "mirona"] }[arrival as string] ?? [arrival];
  const recorded = () => fetch(own ?? `/winky/sonidos/${arrival}${language === "es" ? "" : `-${language}`}.wav?v=${soundsVersion}`).then((response) => response.ok ? response.blob() : null);
  const [sound] = await Promise.all([
    !recordedOnly && (arrival === "moto" || arrival === "hombro") ? sung(arrival, language, recorded) : recorded(),
    ...drawings.map((name): Promise<unknown> => {
      if (hasFilm(name)) return filmImage(name); 
      const image = new Image();
      image.src = `/winky/${name}.webp`;
      keep.push(image);
      return image.decode();
    }),
  ]);
  return sound;
}

/** Las que ya se bajaron, con sus dibujos a mano para que el navegador no los suelte. */
const prepared = new Map<string, { loading: ReturnType<typeof loadArrival>; images: HTMLImageElement[] }>();
/** Deja lista una llegada antes de que haga falta: cuando toque, sale en ese mismo momento. */
export function prepareArrival(arrival: Arrival) {
  void drawingReady();
  const key = `${arrival}-${chosenLanguage()}`;
  const saved = prepared.get(key);
  if (saved) return saved.loading;
  const images: HTMLImageElement[] = [];
  const loading = loadArrival(arrival, images);
  prepared.set(key, { loading, images });
  // Si falló la conexión, la próxima vez se intenta de nuevo.
  loading.then((sound) => { if (!sound) prepared.delete(key); }, () => prepared.delete(key));
  return loading;
}

/** Qué parte del camino lleva cuando ya está plantada en el centro; lo demás es irse para dejarle el sitio al cuadro. */
const landedAt = (arrival: Arrival) => arrival === "violin" ? 0.955 : 0.88;
/** Si el sonido se queda trabado, el cuadro sale igual. */
const stuckMs = 8_000;

/** Espera a que el sonido nuevo esté sonando de verdad, no solo pedido; si no arranca pronto, sigue sin él. */
async function sounding(before: string) {
  const audio = winkyPlayer();
  const until = Date.now() + 2500;
  while (Date.now() < until && (audio.src === before || audio.paused || audio.currentTime === 0)) await wait(16);
}

/**
 * Winky llega: espera a que pase la bienvenida, y entonces sale el dibujo (`show`) con su sonido a la vez.
 * Si al llegar al centro no ha terminado de hablar, se queda ahí hasta que termine, y solo entonces sale el cuadro. Si aún no se puede oír nada, llega callada.
 * "soon": responde a algo que el cliente acaba de hacer, y sale en el momento; debe estar preparada con `prepareArrival`. Si la conexión no dio tiempo, sale igual.
 */
export async function arrive({ arrival, sound: own, soon = false, recordedOnly = false, patience, active, audible, say, show }: { arrival: Arrival; /** Con este sonido, en lugar del suyo. */ sound?: string; soon?: boolean; /** Sale a menudo: canta la grabación, sin gastar créditos de voz. */ recordedOnly?: boolean; /** Cuánto espera como máximo a que termine la bienvenida. */ patience?: number; active: () => boolean; audible: () => Promise<void>; say: (parts: { sound?: boolean; source: Promise<Blob> }[]) => Promise<boolean>; show: () => void }) {
  const loading = (soon ? prepareArrival(arrival) : loadArrival(arrival, [], recordedOnly, own)).catch((error: unknown) => { console.warn("No se pudo preparar la llegada de Winky.", error); return null; });
  await Promise.all([afterGreeting(active, soon, patience), soon ? null : drawingReady()]);
  await whenVisible();
  const [sound, canHear] = await Promise.all([Promise.race([loading, wait(soon ? 700 : 5000).then(() => null)]), Promise.race([audible().then(() => true), wait(soon ? 150 : 600).then(() => false)])]);
  // Con una pregunta u otro aviso abierto espera: si no, le quedaría encima y no se podría contestar. La de por qué no trabaja no espera.
  // Y si otra animación está pasando, o a punto de salir, espera a que termine y se vaya.
  const isBusy = () => arrival !== "policia" && active() && (soon ? document.querySelector(".staff-dialog, .winky-stage") !== null : isOnStage(".staff-dialog, .winky-stage, .winky-stroll, .cart-ride"));
  while (isBusy()) {
    while (isBusy()) await wait(400);
    if (!soon && active()) await wait(breathMs);
  }
  if (!active()) return;
  const leave = takeStage(active);
  try {
    await perform({ arrival, soon, active, say, show, sound: canHear ? sound : null });
  } finally {
    leave();
  }
}

/** Sale con su sonido, y termina cuando se va o cuando le deja el sitio al cuadro. */
async function perform({ arrival, soon, active, say, show, sound }: Pick<Parameters<typeof arrive>[0], "arrival" | "active" | "say" | "show"> & { soon: boolean; /** Null: llega callada. */ sound: Blob | null }) {
  let speaking = Boolean(sound);
  const before = winkyPlayer().src;
  const spoken = sound ? say([{ sound: true, source: Promise.resolve(sound) }]).catch((error: unknown) => {
    if (error instanceof DOMException && error.name === "NotAllowedError") lockVoice();
    else console.warn("No se pudo oír la llegada de Winky.", error);
  }).finally(() => { speaking = false; }) : null;
  // Primero suena y en ese momento sale: con la página ocupada, el sonido arrancaba cuando ella ya se había ido.
  if (spoken) await Promise.race([sounding(before), spoken, ...(soon ? [wait(500)] : [])]);
  if (!active()) return;
  show();
  const run = arrivalMs(arrival);
  // El violín no se despide: apenas se acaba la música sale el cuadro.
  const landed = landedAt(arrival);
  await wait(run * landed);
  if (speaking && active()) {
    // Esta clase detiene a la vez su camino y la salida del cuadro.
    const stage = document.querySelector(".winky-stage");
    stage?.classList.add("is-speaking");
    await Promise.race([spoken, wait(stuckMs)]);
    stage?.classList.remove("is-speaking");
  }
  await wait(run * (1 - landed));
}

/** Llega, y después dice su mensaje. Si el navegador le quita la voz, lo intenta otra vez con el próximo toque. Devuelve si se oyó completo. */
export async function arriveAndTalk({ voice, ...arriving }: Omit<Parameters<typeof arrive>[0], "say"> & { voice: () => Promise<Blob>; say: ReturnType<typeof useWinkyVoice>["say"] }) {
  const source = voice();
  source.catch(() => {});
  await arrive(arriving);
  while (arriving.active()) {
    await arriving.audible();
    if (!arriving.active()) return false;
    try {
      return await arriving.say([bark, { source }]);
    } catch (error) {
      if (!(error instanceof DOMException && error.name === "NotAllowedError")) throw error;
      lockVoice();
    }
  }
  return false;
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
