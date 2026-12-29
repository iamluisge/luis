import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** El WhatsApp de los empleados, y si ya lo confirmaron con el código. */
export async function readStaffWhatsapps() {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_whatsapps");
  if (error) console.warn("No se pudieron leer los WhatsApp de los empleados.", error);
  return (data ?? []) as { id: string; whatsapp: string; confirmed?: boolean }[];
}
