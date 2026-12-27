import { Buffer } from "node:buffer";
import { NextResponse } from "next/server";
import { dayParts, firstNameOf, helloOf, welcomeText, type DayPart } from "@/lib/greeting";
import { isStaffRole } from "@/lib/staff";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 20;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const lettersOf = (text: string) => text.normalize("NFD").replace(/[^a-zA-Z]/g, "").toLowerCase();

/** El saludo del personal, con voz. El texto lo arma el servidor: nadie puede pedirle que diga otra cosa. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token ? getSupabaseClient(token) : null;
  if (!token || !client) return jsonError("Inicia sesión.", 401);
  const { data: auth, error: authError } = await client.auth.getUser(token);
  if (authError || !auth.user) return jsonError("Inicia sesión.", 401);
  const { data: profile, error: profileError } = await client.from("profiles").select("full_name, role").eq("id", auth.user.id).maybeSingle();
  if (profileError) {
    console.error("No se pudo comprobar quién pide el saludo.", profileError);
    return jsonError("No se pudo validar tu cuenta.", 500);
  }
  if (!isStaffRole(profile?.role)) return jsonError("El saludo es solo para el personal.", 403);

  const part: unknown = (await request.json().catch(() => null))?.part;
  if (typeof part !== "string" || !Object.hasOwn(dayParts, part)) return jsonError("Falta la parte del día.", 400);
  const apiKey = process.env.OPENAI_API_KEY;
  if (!apiKey) return jsonError("Falta conectar la voz.", 503);

  const text = `${helloOf(part as DayPart, firstNameOf(profile.full_name ?? ""))} ${welcomeText}`;
  try {
    const response = await fetch("https://api.openai.com/v1/chat/completions", {
      method: "POST",
      headers: { Authorization: `Bearer ${apiKey}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(15_000),
      body: JSON.stringify({
        model: "gpt-audio-1.5",
        modalities: ["text", "audio"],
        audio: { voice: "marin", format: "mp3" },
        store: false,
        messages: [
          { role: "system", content: "Eres la voz femenina de bienvenida de Winkel, una tienda dominicana. Lee en voz alta exactamente el texto que recibes, sin añadir, quitar ni responder nada. Español latino con acento dominicano suave, tono cálido, alegre y elegante, ritmo natural." },
          { role: "user", content: text },
        ],
      }),
    });
    if (!response.ok) throw new Error(`HTTP ${response.status} ${(await response.text()).slice(0, 300)}`);
    const audio = (await response.json()).choices?.[0]?.message?.audio as { data?: string; transcript?: string } | undefined;
    if (!audio?.data || lettersOf(audio.transcript ?? "") !== lettersOf(text)) throw new Error("La voz no dijo el saludo tal como es.");
    return new Response(new Uint8Array(Buffer.from(audio.data, "base64")), { headers: { "Content-Type": "audio/mpeg", "Cache-Control": "private, no-store" } });
  } catch (error) {
    console.error("No se pudo preparar la voz del saludo.", error);
    return jsonError("No se pudo preparar la voz.", 502);
  }
}
