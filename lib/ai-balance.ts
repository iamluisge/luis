import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { after } from "next/server";
import { aiStart } from "@/lib/news-looks";
import { tellOwner } from "@/lib/owner-notice";

/** Solo en el servidor. Avisa al dueño antes de que se acaben los créditos de la inteligencia artificial, no después. */
export const lowBalance = 5;
const checkEveryMs = 15 * 60_000;
export type Balance = { amount: number; since: string; spent_before: number; saved_at: string; left_amount: number; checked_at: string };
export const hasCostsKey = () => Boolean(process.env.OPENAI_ADMIN_KEY);
export const utcDay = (date = new Date()) => date.toISOString().slice(0, 10);

/** Lo gastado en OpenAI desde el comienzo de ese día (hora UTC). Pide la clave de administración: la normal no puede verlo. */
export async function spentSince(day: string) {
  let spent = 0;
  let page = "";
  do {
    const query = new URLSearchParams({ start_time: String(Date.parse(`${day}T00:00:00Z`) / 1000), bucket_width: "1d", limit: "180", ...(page && { page }) });
    const response = await fetch(`https://api.openai.com/v1/organization/costs?${query}`, { headers: { Authorization: `Bearer ${process.env.OPENAI_ADMIN_KEY}` }, cache: "no-store", signal: AbortSignal.timeout(15_000) });
    if (!response.ok) throw new Error(`OpenAI no dijo lo gastado: HTTP ${response.status}`);
    const { data, has_more: more, next_page: next } = await response.json() as { data: { results: { amount: { value: number | string } }[] }[]; has_more?: boolean; next_page?: string | null };
    for (const { results } of data) for (const { amount } of results) spent += Number(amount.value);
    page = more && next ? next : "";
  } while (page);
  return spent;
}

/** Vuelve a calcular lo que queda y, si ya está bajo, avisa una vez por recarga. */
export async function checkBalance(client: SupabaseClient, force = false) {
  const { data, error } = await client.from("ai_balance").select("amount, since, spent_before, saved_at, left_amount, checked_at").maybeSingle<Balance>();
  if (error) throw error;
  if (!data || !hasCostsKey() || (!force && Date.now() - Date.parse(data.checked_at) < checkEveryMs)) return data;
  const left = Math.max(0, Number(data.amount) - Math.max(0, await spentSince(data.since) - Number(data.spent_before)));
  const checked = { left_amount: Math.round(left * 100) / 100, checked_at: new Date().toISOString() };
  const { error: saveError } = await client.from("ai_balance").update(checked).eq("id", true);
  if (saveError) throw saveError;
  if (left <= lowBalance) await tellOwner(client, `ia-bajo-${data.saved_at.slice(0, 19)}`,
    `${aiStart}quedan unos US$${left.toFixed(2)} de créditos en OpenAI (ChatGPT). Recarga antes de que se acaben, para que no se detengan Winky, la búsqueda por foto ni el dictado: https://platform.openai.com/settings/organization/billing Después de recargar, anota el saldo nuevo en Configuración > Winky.`);
  return { ...data, ...checked };
}

/** ElevenLabs sí dice cuánto queda: se avisa cuando falta la quinta parte del mes. */
async function checkVoice(client: SupabaseClient) {
  const response = await fetch("https://api.elevenlabs.io/v1/user/subscription", { headers: { "xi-api-key": process.env.ELEVENLABS_API_KEY! }, cache: "no-store", signal: AbortSignal.timeout(10_000) });
  if (!response.ok) throw new Error(`ElevenLabs no dijo lo que queda: HTTP ${response.status}`);
  const { character_count: used, character_limit: all, next_character_count_reset_unix: reset } = await response.json() as { character_count: number; character_limit: number; next_character_count_reset_unix?: number };
  if (all > 0 && all - used <= all / 5) await tellOwner(client, `voz-bajo-${reset ?? utcDay().slice(0, 7)}`,
    `${aiStart}a la voz de Winky (ElevenLabs) le quedan ${Math.max(0, all - used).toLocaleString("en-US")} de ${all.toLocaleString("en-US")} letras de este mes. Si se acaban, hablará con la voz de reserva. Para subir de plan: https://elevenlabs.io/app/subscription`);
}

let lastLook = 0;
/** Se llama cada vez que se usa la inteligencia artificial; mira de verdad cada 15 minutos, después de contestar. Nunca lanza un error. */
export function watchBalance() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey || Date.now() - lastLook < checkEveryMs) return;
  lastLook = Date.now();
  const look = async () => {
    const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    if (hasCostsKey()) await checkBalance(client).catch((cause) => console.error("No se pudo mirar el saldo de OpenAI.", cause));
    if (process.env.ELEVENLABS_API_KEY) await checkVoice(client).catch((cause) => console.error("No se pudo mirar lo que queda de ElevenLabs.", cause));
  };
  try { after(look); } catch { void look(); }
}
