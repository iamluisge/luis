import { Buffer } from "node:buffer";
import { createHmac, timingSafeEqual } from "node:crypto";
import { unstable_cache } from "next/cache";
import type { Language } from "@/lib/i18n";
import { watchBalance } from "@/lib/ai-balance";
import { watchCredit } from "@/lib/openai-credit";

/** Solo en el servidor: la voz de Winky. */
const accents: Record<Language, string> = {
  es: "Español latino con acento dominicano suave.",
  en: "Inglés estadounidense.",
  ht: "Criollo haitiano.",
};

async function recordOpenAi(text: string, language: Language) {
  const response = await fetch("https://api.openai.com/v1/audio/speech", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.OPENAI_API_KEY}`, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(20_000),
    body: JSON.stringify({
      model: "gpt-4o-mini-tts",
      voice: "coral",
      input: text,
      instructions: `Eres Winky, una perrita robot de caricatura. Voz de niña: muy aguda, finita, femenina, dulce y coqueta, siempre en la parte más alta del registro, nunca grave ni ronca. Entusiasmo desbordado, como una asistente robot programada para estar siempre feliz: cantarina, burbujeante, y cada oración termina subiendo el tono. Habla despacio y pronuncia nítida cada palabra. ${accents[language]}`,
      response_format: "mp3",
    }),
  });
  if (!response.ok) {
    const failure = await response.text();
    await watchCredit(response, failure);
    throw new Error(`HTTP ${response.status} ${failure.slice(0, 300)}`);
  }
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}
/** «The Perpetual Assistant», de ElevenLabs: la voz que eligió el dueño. Las de su biblioteca piden un plan de pago. */
const chosenVoice = "mJX5fbERXncCOn6H5Lc7";
async function recordElevenLabs(text: string, language: Language, sings = false) {
  // El modelo rápido no habla criollo haitiano ni canta.
  const model = sings || language === "ht" ? { model_id: "eleven_v3" } : { model_id: "eleven_flash_v2_5", language_code: language };
  const response = await fetch(`https://api.elevenlabs.io/v1/text-to-speech/${chosenVoice}?output_format=mp3_44100_128`, {
    method: "POST",
    headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY!, "Content-Type": "application/json" },
    signal: AbortSignal.timeout(12_000),
    body: JSON.stringify({ text, ...model }),
  });
  if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
  return Buffer.from(await response.arrayBuffer()).toString("base64");
}

// Lo mismo dicho otra vez no se vuelve a pagar.
const month = { revalidate: 60 * 60 * 24 * 30 };
const openAi = unstable_cache(recordOpenAi, ["winky-voz-openai"], month);
const elevenLabs = unstable_cache(recordElevenLabs, ["winky-voz-elevenlabs", chosenVoice], month);

/** La respuesta con la voz de Winky. Si la elegida no está conectada o se quedó sin saldo, habla con la de reserva. */
export async function winkySays(text: string, language: Language) {
  watchBalance();
  const chosen = process.env.ELEVENLABS_API_KEY
    ? await elevenLabs(text, language).catch((error: unknown) => { console.error("ElevenLabs no pudo hablar: Winky usa la voz de reserva.", error); return null; })
    : null;
  return new Response(new Uint8Array(Buffer.from(chosen ?? await openAi(text, language), "base64")), {
    // Así sabe la página que esta ya suena como debe y no hay que agudizarla.
    headers: { "Content-Type": chosen ? "audio/mpeg; voice=natural" : "audio/mpeg", "Cache-Control": "private, no-store" },
  });
}

/** Lo que canta al llegar, en la moto y moviendo los hombros: a capela y con la voz elegida. Sin ella no hay respuesta, y la página usa su grabación. */
const songs = {
  moto: {
    es: "[singing happily] ¡Acelera, aceleraaa, que me gusta la cola de motoraaa! [giggles]",
    en: "[singing happily] Faster, fasterrr! I love riding on the baaack! [giggles]",
    ht: "[singing happily] Pi vit, pi viiit! Mwen renmen monte dèyè moto aaa! [giggles]",
  },
  // Sin la «h»: con ella la voz decía «jombro».
  hombro: {
    es: "[singing playfully] ¡Dame ombro! ¡Ay, ay, aaay! [giggles]",
    en: "[singing playfully] Give me shooulder! Ay, ay, aaay! [giggles]",
    ht: "[singing playfully] Ban m zepòòl! Ay, ay, aaay! [giggles]",
  },
} satisfies Record<string, Record<Language, string>>;
export async function winkySings(song: unknown, language: Language) {
  if (!process.env.ELEVENLABS_API_KEY || (song !== "moto" && song !== "hombro")) return null;
  watchBalance();
  const sung = await elevenLabs(songs[song][language], language, true).catch((error: unknown) => { console.error("ElevenLabs no pudo cantar: se usa la grabación.", error); return null; });
  return sung && new Response(new Uint8Array(Buffer.from(sung, "base64")), { headers: { "Content-Type": "audio/mpeg; voice=natural", "Cache-Control": "private, max-age=86400" } });
}

/** Solo se le pone voz a lo que Winky contestó: el texto vuelve con este sello. */
export const sealOf = (text: string, language: Language) =>
  createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY ?? "").update(`winky-voz|${language}|${text}`).digest("base64url");
export function isSealed(text: string, language: Language, seal: string) {
  const expected = Buffer.from(sealOf(text, language));
  const given = Buffer.from(seal);
  return Boolean(process.env.SUPABASE_SERVICE_ROLE_KEY) && given.length === expected.length && timingSafeEqual(given, expected);
}
