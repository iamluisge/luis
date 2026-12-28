import { createClient } from "@supabase/supabase-js";
import { aiStart } from "@/lib/news-looks";
import { tellOwner } from "@/lib/owner-notice";

/** Sin créditos, WhaTicket acepta los mensajes y no los entrega: se le avisa al dueño, una vez al día. Nunca lanza un error. */
export async function warnNoCredits() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return;
  try {
    await tellOwner(createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }), `whaticket-${new Date().toISOString().slice(0, 10)}`,
      `${aiStart}se acabaron los créditos de WhaTicket. Los avisos de pedidos solo les llegan a quienes escribieron en las últimas 24 horas. Para recargar, en WhaTicket: Campañas > Añadir créditos de campaña. https://app.whaticket.com`);
  } catch (cause) {
    console.error("No se pudo avisar de que se acabaron los créditos de WhaTicket.", cause);
  }
}
