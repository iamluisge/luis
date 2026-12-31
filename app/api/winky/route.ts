import { createHash } from "node:crypto";
import { readBlocked } from "@/lib/app-blocked-list";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { isLanguage } from "@/lib/greeting";
import { getAccessToken } from "@/lib/supabase-server";
import { accountFacts, type Account } from "@/lib/winky-desk";
import { askWinky, storeFacts, type Article, type StoreFacts, type Turn, type Visitor } from "@/lib/winky-web";
import { sealOf } from "@/lib/winky-speaker";
import { winkyFlowIsOn } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 30;

const jsonError = (error: string, status: number) => NextResponse.json({ error }, { status });
const maxTurns = 10;

function readTurns(value: unknown): Turn[] | null {
  if (!Array.isArray(value) || value.length === 0 || value.length > 60) return null;
  const turns = value.slice(-maxTurns).map((turn: { from?: unknown; text?: unknown } | null) => ({ from: turn?.from, text: typeof turn?.text === "string" ? turn.text.replace(/\s+/g, " ").trim().slice(0, 600) : "" }));
  if (turns.some(({ from, text }) => (from !== "customer" && from !== "winky") || !text) || turns.at(-1)?.from !== "customer") return null;
  return turns as Turn[];
}

/** Quién pregunta, según su sesión: así Winky no le pide registrarse a quien ya entró. */
async function whoAsks(client: SupabaseClient, token: string | undefined): Promise<{ visitor: Visitor; prices: Account["prices"] }> {
  if (!token) return { visitor: { kind: "guest" }, prices: {} };
  const { data: auth, error: authError } = await client.auth.getUser(token);
  if (authError || !auth.user) return { visitor: { kind: "guest" }, prices: {} };
  const unknown = { visitor: { kind: "signed-in" as const }, prices: {} };
  const { data: buyer, error } = await client.from("customers").select("code, phone").eq("profile_id", auth.user.id).maybeSingle();
  if (error) console.error("Winky no pudo saber qué cliente pregunta.", error);
  if (!buyer?.phone) return unknown;
  const { data, error: accountError } = await client.rpc("assistant_account", { p_phone: buyer.phone });
  if (accountError) console.error("Winky no pudo leer la cuenta del cliente.", accountError);
  const account = data as Account | null;
  if (!account?.customer || account.customer.code !== buyer.code) return unknown;
  const wholesale = account.customer.active && account.customer.price_type === "wholesale";
  return { visitor: { kind: "customer", account: accountFacts(account.customer, true), wholesale }, prices: wholesale ? account.prices : {} };
}

/** Las preguntas de los clientes en la página. No hace falta cuenta: la base de datos pone el tope de cada persona. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { turns?: unknown; language?: unknown } | null;
  const turns = readTurns(body?.turns);
  if (!turns || !isLanguage(body?.language)) return jsonError("Escribe tu pregunta.", 400);
  const { language } = body;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  const apiKey = process.env.OPENAI_API_KEY;
  if (!url || !serviceKey || !apiKey) return jsonError("Winky no está disponible ahora.", 503);

  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  const origin = request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0].trim() ?? "";
  const [{ data, error }, { data: products, error: productsError }, flowIsOn, { visitor, prices }] = await Promise.all([
    client.rpc("web_question", { p_sender: createHash("sha256").update(origin).digest("hex") }),
    client.from("inventory_products").select("id, name, category, retail_price, inventory_variants(stock)").eq("is_listed", true).order("created_at", { ascending: false }).limit(200),
    winkyFlowIsOn(),
    whoAsks(client, getAccessToken(request)),
  ]);
  // En la aplicación hay productos que no pueden salir: Winky tampoco los menciona. Si no se sabe cuáles son, contesta sin nombrar artículos.
  const blocked = request.headers.has("x-winkel-app") ? await readBlocked(client) : [];
  const out = new Set(blocked?.map((product) => product.id));
  if (error) {
    console.error("Winky no pudo leer los datos de la tienda.", error);
    return jsonError("Winky no está disponible ahora.", 503);
  }
  if (productsError) console.error("Winky no pudo leer los artículos.", productsError);
  const facts = data as StoreFacts;
  if (!facts.allowed) return jsonError("Hiciste muchas preguntas por hoy.", 429);
  const articles: Article[] = (blocked ? products ?? [] : []).filter((product) => !out.has(String(product.id))).map((product) => ({
    id: String(product.id), name: String(product.name), category: String(product.category), price: Number(product.retail_price),
    available: product.inventory_variants.some((variant) => Number(variant.stock) > 0),
    ...(prices[product.id]?.wholesale?.length === 4 ? { tiers: prices[product.id].wholesale!.map(Number) } : {}),
  }));
  const reply = await askWinky({ apiKey, turns, language: body.language, facts: storeFacts(facts, facts.winky && flowIsOn), articles, visitor });
  return reply ? NextResponse.json({ ...reply, spoken: reply.spoken.map((text) => ({ text, seal: sealOf(text, language) })) }) : jsonError("Winky no pudo contestar.", 502);
}
