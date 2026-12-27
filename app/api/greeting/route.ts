import { NextResponse } from "next/server";
import { firstNameOf, greetingOf, isDayPart, isLanguage } from "@/lib/greeting";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { winkySays } from "@/lib/winky-speaker";

export const runtime = "nodejs";
export const maxDuration = 25;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });

/** De quién dice ser el permiso. Solo sirve para preguntar: quien lo comprueba es la base de datos. */
function userIdOf(token: string) {
  try {
    const { sub } = JSON.parse(Buffer.from(token.split(".")[1] ?? "", "base64url").toString()) as { sub?: unknown };
    return typeof sub === "string" ? sub : null;
  } catch {
    return null;
  }
}

/** El saludo con la voz de Winky. El texto lo arma el servidor: nadie puede pedirle que diga otra cosa. */
export async function POST(request: Request) {
  const body: unknown = await request.json().catch(() => null);
  const { piece, part, language, turn } = (body ?? {}) as { piece?: unknown; part?: unknown; language?: unknown; turn?: unknown };
  if (!isDayPart(part) || !isLanguage(language)) return jsonError("Falta la parte del día o el idioma.", 400);
  if (!process.env.OPENAI_API_KEY) return jsonError("Falta conectar la voz.", 503);

  // Sin cuenta se saluda sin nombre, y la bienvenida no lo lleva.
  let name = "";
  const token = piece === "welcome" ? null : getAccessToken(request);
  if (token) {
    const client = getSupabaseClient(token);
    if (!client) return jsonError("Falta configurar Supabase.", 503);
    // Una sola consulta, para no hacer esperar: la base de datos comprueba el permiso al leer el nombre.
    const user = userIdOf(token);
    if (!user) return jsonError("Inicia sesión.", 401);
    const { data: profile, error: profileError } = await client.from("profiles").select("full_name").eq("id", user).maybeSingle();
    if (profileError) {
      console.error("No se pudo saber a quién saludar.", profileError);
      return jsonError("No se pudo validar tu cuenta.", 500);
    }
    name = firstNameOf(profile?.full_name ?? "");
  }

  const { hello, welcome } = greetingOf(part, name, language, Math.abs(Math.trunc(Number(turn))) || 0);
  try {
    return await winkySays(piece === "hello" ? hello : piece === "welcome" ? welcome : `${hello} ${welcome}`, language);
  } catch (error) {
    console.error("No se pudo preparar la voz del saludo.", error);
    return jsonError("No se pudo preparar la voz.", 502);
  }
}
