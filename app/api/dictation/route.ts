import { NextResponse } from "next/server";
import { watchBalance } from "@/lib/ai-balance";
import { watchCredit } from "@/lib/openai-credit";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 45;

const maxSize = 4 * 1024 * 1024;
/** Lo que graba cada navegador, con la terminación que espera OpenAI. */
const extensions: Record<string, string> = { "audio/webm": "webm", "video/webm": "webm", "audio/mp4": "mp4", "video/mp4": "mp4", "audio/ogg": "ogg", "audio/wav": "wav", "audio/mpeg": "mp3" };
const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Pasa a texto lo que el empleado dijo por el micrófono. La grabación no se guarda. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token ? getSupabaseClient(token) : null;
  if (!token || !client) return jsonError("La sesión expiró. Inicia sesión de nuevo.", 401);
  try {
    if (!(await isAdmin(client, token))) return jsonError("Solo la administración puede dictar.", 403);
  } catch {
    return jsonError("No se pudo validar tu cuenta.", 500);
  }
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return jsonError("Falta conectar la inteligencia artificial. Escribe la explicación.", 503);

  const audio = (await request.formData().catch(() => null))?.get("audio");
  const extension = audio instanceof File ? extensions[audio.type.split(";")[0]] : undefined;
  if (!(audio instanceof File) || !extension || audio.size === 0 || audio.size > maxSize) return jsonError("No se pudo leer la grabación. Inténtalo otra vez.", 400);

  try {
    const body = new FormData();
    body.append("model", "gpt-transcribe");
    body.append("file", new File([await audio.arrayBuffer()], `voz.${extension}`, { type: audio.type.split(";")[0] }));
    const response = await fetch("https://api.openai.com/v1/audio/transcriptions", { method: "POST", headers: { Authorization: `Bearer ${apiKey}` }, signal: AbortSignal.timeout(40_000), body });
    const result = await response.json().catch(() => null) as { text?: string; error?: { message?: string } } | null;
    if (!response.ok) {
      console.error("OpenAI dictation failed.", { status: response.status, message: result?.error?.message });
      await watchCredit(response, JSON.stringify(result));
      return jsonError(response.status === 429 ? "La cuenta de inteligencia artificial llegó a su límite o no tiene saldo." : "No se pudo pasar tu voz a texto. Inténtalo otra vez.", 502);
    }
    watchBalance();
    const text = result?.text?.trim().slice(0, 600);
    return text ? NextResponse.json({ text }) : jsonError("No se escuchó nada. Acércate al micrófono y pulsa «Hablar» otra vez.", 422);
  } catch (error) {
    console.error("OpenAI dictation request failed.", error);
    return jsonError("La inteligencia artificial no respondió. Inténtalo otra vez.", 502);
  }
}
