/** Cada cuánto se mide la voz. */
const slice = 0.025;
/** La boca se adelanta un poquito: el cuadro tarda en pintarse. */
const lead = 0.04;
let playing: { audio: HTMLAudioElement; loudness: Float32Array | null } | null = null;

/** Escucha de antemano lo que Winky va a decir, para que la boca abra y cierre con cada sílaba. */
export async function followVoice(audio: HTMLAudioElement, source: Blob | string) {
  const mine = playing = { audio, loudness: null as Float32Array | null };
  try {
    const bytes = await (typeof source === "string" ? await fetch(source) : source).arrayBuffer();
    const sound = await new OfflineAudioContext(1, 1, 22_050).decodeAudioData(bytes);
    const samples = sound.getChannelData(0);
    const size = Math.round(sound.sampleRate * slice);
    const loudness = new Float32Array(Math.ceil(samples.length / size));
    for (let index = 0; index < loudness.length; index += 1) {
      const piece = samples.subarray(index * size, (index + 1) * size);
      let sum = 0;
      for (const value of piece) sum += value * value;
      loudness[index] = Math.sqrt(sum / piece.length);
    }
    // Se compara con lo más alto de ella misma: una voz bajita también abre la boca completa.
    const top = [...loudness].sort((a, b) => a - b)[Math.floor(loudness.length * .93)] || 1;
    mine.loudness = loudness.map((value) => Math.min(1, Math.max(0, value / top - .08) ** .8));
  } catch (error) {
    console.warn("No se pudo medir la voz de Winky: moverá la boca a su aire.", error);
  }
}

/** Cuánto debe abrir la boca ahora mismo, de 0 a 1. Vacío: no está sonando nada, o todavía no se midió. */
export function mouthLevel() {
  if (!playing?.loudness || playing.audio.paused || playing.audio.ended) return null;
  return playing.loudness[Math.floor((playing.audio.currentTime + lead) / slice)] ?? 0;
}
