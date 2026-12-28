import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** El WhatsApp de cada empleado, por su cuenta. Si no se pueden leer, se imprime sin ellos. */
export async function staffWhatsapps(): Promise<Record<string, string>> {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_whatsapps");
  if (error) console.warn("No se pudieron leer los WhatsApp de los empleados.", error);
  return Object.fromEntries(((data ?? []) as { id: string; whatsapp: string }[]).map(({ id, whatsapp }) => [id, whatsapp]));
}
