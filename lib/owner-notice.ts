import type { SupabaseClient } from "@supabase/supabase-js";
import { hasWhaticket, sendWhatsApp } from "@/lib/whaticket";

/** Solo en el servidor. Avisa al dueño en Novedades y por WhatsApp, una sola vez por cada "key". "client" usa la clave de servicio. */
export async function tellOwner(client: SupabaseClient, key: string, body: string) {
  const { data, error } = await client.rpc("owner_notice", { p_key: key, p_body: body });
  if (error) throw error;
  const people = (data as { full_name: string; phone: string | null }[])
    .map(({ full_name: name, phone }) => ({ name, phone: phone?.replace(/^1(?=\d{10}$)/, "") ?? "" }))
    .filter(({ phone }) => /^\d{10}$/.test(phone));
  if (people.length === 0 || !hasWhaticket()) return;
  const failure = await sendWhatsApp(people.map(({ name, phone }) => ({ phone, name, body: `⚠️ ${body}`, variables: [name, body] })), { campaign: "Avisos del sistema", template: "system", urgent: true });
  if (failure) console.error(`No se pudo avisar al dueño por WhatsApp: ${failure}`);
}
