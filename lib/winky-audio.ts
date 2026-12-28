/**
 * El único reproductor de Winky. El navegador, sobre todo el del teléfono, solo deja sonar el que arrancó con un toque:
 * por eso es uno para toda la página, y el primer toque de la persona (entrar, escribir, lo que sea) lo deja listo.
 */
const gestures = ["pointerup", "touchend", "click", "keydown"] as const;

let player: HTMLAudioElement | null = null;
let silence = "";
let unlocked = false;
let listening = false;
let triedAlone = false;
let askedForBark = false;
const waiting: (() => void)[] = [];

export const voiceTurn = { current: 0, release: null as (() => void) | null };

/** El ladrido, ya acelerado y sin silencios: así termina solo y ningún teléfono lo corta a la mitad. */
export const barkFile = "/winky/ladrido-corto.wav";
let barkReady = "";
/** Se baja antes de hacer falta, para que no se trabe esperando la conexión. */
async function loadBark() {
  try {
    const response = await fetch(barkFile);
    if (response.ok) barkReady = URL.createObjectURL(await response.blob());
  } catch (error) {
    console.warn("No se pudo preparar el ladrido: se oirá directo de la página.", error);
  }
}
export const barkUrl = () => barkReady || barkFile;

export function winkyPlayer() {
  if (!player) {
    player = new Audio();
    player.preservesPitch = false;
    // Los iPhone de antes lo llaman de otra forma.
    Object.assign(player, { webkitPreservesPitch: false });
    // Al pasar a otra pestaña deja de oírse: Winky no suena donde no se ve.
    const mute = () => { player!.muted = document.visibilityState !== "visible"; };
    mute();
    document.addEventListener("visibilitychange", mute);
  }
  return player;
}

/** Un instante de silencio, en WAV: sirve para pedir permiso sin que se oiga nada. */
function silentClip() {
  if (silence) return silence;
  const samples = 800;
  const view = new DataView(new ArrayBuffer(44 + samples));
  const text = (at: number, value: string) => [...value].forEach((letter, index) => view.setUint8(at + index, letter.charCodeAt(0)));
  text(0, "RIFF"); view.setUint32(4, 36 + samples, true); text(8, "WAVEfmt ");
  view.setUint32(16, 16, true); view.setUint16(20, 1, true); view.setUint16(22, 1, true);
  view.setUint32(24, 8000, true); view.setUint32(28, 8000, true); view.setUint16(32, 1, true); view.setUint16(34, 8, true);
  text(36, "data"); view.setUint32(40, samples, true);
  for (let index = 0; index < samples; index += 1) view.setUint8(44 + index, 128);
  silence = `data:audio/wav;base64,${window.btoa(String.fromCharCode(...new Uint8Array(view.buffer)))}`;
  return silence;
}

function prime() {
  if (unlocked) return;
  const audio = winkyPlayer();
  // Un toque llega como varios avisos seguidos: no se vuelve a cargar lo mismo.
  if (audio.src !== silentClip()) audio.src = silentClip();
  audio.play().then(() => {
    unlocked = true;
    for (const event of gestures) window.removeEventListener(event, prime, true);
    listening = false;
    for (const next of waiting.splice(0)) next();
  }).catch(() => { /* Todavía no hay permiso: se intenta otra vez con el próximo toque. */ });
}

/** Desde que abre la página, cualquier toque deja lista la voz. */
export function listenForTouch() {
  if (!askedForBark) {
    askedForBark = true;
    void loadBark();
  }
  if (unlocked || listening) return;
  listening = true;
  for (const event of gestures) window.addEventListener(event, prime, { capture: true, passive: true });
}

/** Espera a que Winky se pueda oír: enseguida si el navegador ya lo permite; si no, con el primer toque. */
export function whenAudible() {
  if (unlocked) return Promise.resolve();
  return new Promise<void>((next) => {
    waiting.push(next);
    listenForTouch();
    if (!triedAlone) {
      triedAlone = true;
      prime();
    }
  });
}

/** El navegador retiró el permiso: hace falta otro toque. */
export function lockVoice() {
  unlocked = false;
  listenForTouch();
}
