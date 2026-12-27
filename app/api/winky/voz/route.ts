import { NextResponse } from "next/server";
import { isLanguage } from "@/lib/greeting";
import { isStaffRole } from "@/lib/staff";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { isSealed, winkySays } from "@/lib/winky-speaker";
import { helloText, noteText, senderName } from "@/lib/winky-voice";

export const runtime = "nodejs";
export const maxDuration = 25;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const wordsOf = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 15) : [];

/** La voz de Winky: lo que acaba de contestar en la página, o el aviso de una novedad para el equipo. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null) ?? {}) as { text?: unknown; language?: unknown; seal?: unknown; senders?: unknown; topics?: unknown; turn?: unknown; late?: unknown; again?: unknown; hello?: unknown };
  if (!process.env.OPENAI_API_KEY) return jsonError("Falta conectar la voz.", 503);
  let text: string;
  let language: Parameters<typeof winkySays>[1] = "es";
  if (body.hello === true) {
    if (!isLanguage(body.language)) return jsonError("Falta el idioma.", 400);
    ({ language } = body as { language: typeof language });
    text = helloText[language];
  } else if (typeof body.text === "string") {
    if (!isLanguage(body.language) || typeof body.seal !== "string" || !isSealed(body.text, body.language, body.seal)) return jsonError("Ese texto no es de Winky.", 403);
    ({ text } = body);
    language = body.language;
  } else {
    const token = getAccessToken(request);
    const client = token ? getSupabaseClient(token) : null;
    if (!token || !client) return jsonError("Inicia sesión.", 401);
    const { data: auth, error: authError } = await client.auth.getUser(token);
    if (authError || !auth.user) return jsonError("Inicia sesión.", 401);
    const { data: profile, error } = await client.from("profiles").select("role").eq("id", auth.user.id).maybeSingle();
    if (error) {
      console.error("No se pudo comprobar quién oye a Winky.", error);
      return jsonError("No se pudo validar tu cuenta.", 500);
    }
    if (!isStaffRole(profile?.role)) return jsonError("Solo para el equipo.", 403);
    text = noteText({ senders: wordsOf(body.senders).map(senderName), topics: wordsOf(body.topics), turn: Math.abs(Math.trunc(Number(body.turn))) || 0, late: body.late === true, again: body.again === true });
  }
  try {
    return await winkySays(text, language);
  } catch (error) {
    console.error("No se pudo preparar la voz de Winky.", error);
    return jsonError("No se pudo preparar la voz.", 502);
  }
}
