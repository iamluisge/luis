import { NextResponse } from "next/server";
import { isLanguage } from "@/lib/greeting";
import { isStaffRole } from "@/lib/staff";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { isSealed, winkySays, winkySings } from "@/lib/winky-speaker";
import { backSpeech, guestSpeech, mergePrices, pricesSpeech, type PriceNews, type StockAlert } from "@/lib/winky-news";
import { emptyCartLine, orderSentText } from "@/lib/winky-cart";
import { cancelledText, cleanName, helloText, noteText, outsideText, policeText, punchedText, senderName, strikeText } from "@/lib/winky-voice";

export const runtime = "nodejs";
export const maxDuration = 25;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const wordsOf = (value: unknown) => Array.isArray(value) ? value.filter((item): item is string => typeof item === "string").slice(0, 15) : [];

const backOf = (value: unknown) => Array.isArray(value) ? value.slice(0, 15).map((item: { product?: unknown; customer?: unknown } | null) => ({ product: cleanName(item?.product, 80), customer: cleanName(item?.customer, 40) })) : [];

/** La voz de Winky: lo que acaba de contestar en la página, o el aviso de una novedad para el equipo. */
export async function POST(request: Request) {
  const body = (await request.json().catch(() => null) ?? {}) as { text?: unknown; language?: unknown; seal?: unknown; senders?: unknown; topics?: unknown; turn?: unknown; late?: unknown; again?: unknown; hello?: unknown; punched?: unknown; news?: unknown; back?: unknown; police?: unknown; cancelled?: unknown; cart?: unknown; strike?: unknown; song?: unknown; outside?: { main?: unknown; places?: unknown; count?: unknown } };
  if (!process.env.OPENAI_API_KEY) return jsonError("Falta conectar la voz.", 503);
  let text: string;
  let language: Parameters<typeof winkySays>[1] = "es";
  if (body.song !== undefined) return (isLanguage(body.language) && await winkySings(body.song, body.language)) || jsonError("Ahora no puede cantar.", 503);
  // Frases fijas: no hace falta saber quién las oye.
  if (body.hello === true || body.punched === "good" || body.punched === "bad") {
    if (!isLanguage(body.language)) return jsonError("Falta el idioma.", 400);
    ({ language } = body as { language: typeof language });
    text = (body.punched === "good" || body.punched === "bad" ? punchedText[body.punched] : helloText)[language];
  } else if (body.strike === 1 || body.strike === 2) {
    if (!isLanguage(body.language)) return jsonError("Falta el idioma.", 400);
    ({ language } = body as { language: typeof language });
    text = strikeText(body.strike, language);
  } else if (body.cart === "empty" || body.cart === "sent") {
    if (!isLanguage(body.language)) return jsonError("Falta el idioma.", 400);
    ({ language } = body as { language: typeof language });
    text = body.cart === "sent" ? orderSentText[language] : emptyCartLine(language, Number(body.turn));
  } else if (body.news === "prices" || body.news === "back") {
    // Lo que cambió para este cliente sale de la base de datos, no de quien lo pide.
    if (!isLanguage(body.language)) return jsonError("Falta el idioma.", 400);
    ({ language } = body as { language: typeof language });
    const token = getAccessToken(request);
    const client = token ? getSupabaseClient(token) : null;
    if (!client) text = guestSpeech(language);
    else {
      const { data, error } = await client.rpc(body.news === "prices" ? "price_news" : "my_stock_alerts");
      if (error) {
        console.error("No se pudo saber qué cambió para el cliente.", error);
        return jsonError("No se pudo preparar la voz.", 500);
      }
      const prices = body.news === "prices" ? mergePrices(data as PriceNews[]) : [];
      const back = body.news === "back" ? (data as StockAlert[]).filter((alert) => alert.stock > 0) : [];
      if (prices.length + back.length === 0) return jsonError("No hay nada nuevo.", 404);
      text = prices.length > 0 ? pricesSpeech(language, prices) : backSpeech(language, back);
    }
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
    if (isLanguage(body.language)) language = body.language;
    const outside = body.outside;
    const turn = Math.abs(Math.trunc(Number(body.turn))) || 0;
    text = body.police === true ? policeText(turn, language) : body.cancelled ? cancelledText(body.cancelled === "permanent", language) : outside ? outsideText(cleanName(outside.main, 40), wordsOf(outside.places).map((place) => cleanName(place, 40)), Math.min(200, Math.max(1, Math.trunc(Number(outside.count)) || 1)), language)
      : noteText({ senders: wordsOf(body.senders).map(senderName), topics: wordsOf(body.topics), back: backOf(body.back), turn, late: body.late === true, again: body.again === true }, language);
  }
  try {
    return await winkySays(text, language);
  } catch (error) {
    console.error("No se pudo preparar la voz de Winky.", error);
    return jsonError("No se pudo preparar la voz.", 502);
  }
}
