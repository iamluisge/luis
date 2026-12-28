import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Pide al servidor que mande las pre-facturas pendientes. Si falla, la tarea diaria lo reintenta. */
export async function askOrderNotices() {
  try {
    const session = await getSupabaseBrowserClient()?.auth.getSession();
    const token = session?.data.session?.access_token;
    if (token) await fetch("/api/order-notices", { method: "POST", headers: { Authorization: `Bearer ${token}` }, keepalive: true });
  } catch (error) {
    console.error("No se pudo pedir el envío de la pre-factura.", error);
  }
}
