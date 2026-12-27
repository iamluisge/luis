import { createClient } from "@supabase/supabase-js";
import { aiStart } from "@/lib/news-looks";
import { tellOwner } from "@/lib/owner-notice";

const outOfCredit = /insufficient_quota|credit_balance_exhausted|billing_hard_limit_reached/;

/** OpenAI no dice cuánto saldo queda, solo rechaza la llamada cuando ya no hay: ahí se le avisa al dueño, una vez al día. Nunca lanza un error. */
export async function watchCredit(response: Response, body: string) {
  if (response.status !== 429 && response.status !== 402 && response.status !== 400) return;
  if (!outOfCredit.test(body)) return;
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;
  try {
    await tellOwner(createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }), `ia-${new Date().toISOString().slice(0, 10)}`,
      `${aiStart}se acabaron los créditos de OpenAI (ChatGPT), o se llegó al límite del mes. Mientras tanto, Winky no puede contestar en la tienda, y no funcionan la búsqueda por foto ni el dictado. Para recargar: https://platform.openai.com/settings/organization/billing`);
  } catch (cause) {
    console.error("No se pudo avisar de que se acabaron los créditos de OpenAI.", cause);
  }
}
