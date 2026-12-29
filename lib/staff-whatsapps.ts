import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type StaffWhatsapp = { id: string; whatsapp: string; confirmed?: boolean };

export async function readStaffWhatsapps() {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_whatsapps");
  if (error) console.warn("No se pudieron leer los WhatsApp de los empleados.", error);
  return (data ?? []) as StaffWhatsapp[];
}

/** El WhatsApp de cada empleado, por su cuenta. Si no se pueden leer, se imprime sin ellos. */
export async function staffWhatsapps(): Promise<Record<string, string>> {
  return Object.fromEntries((await readStaffWhatsapps()).map(({ id, whatsapp }) => [id, whatsapp]));
}
