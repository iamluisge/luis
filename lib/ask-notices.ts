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

/** Cuánto espera el aviso de un cambio en un pedido confirmado, por si fue un error: el mismo tiempo de "apply_order_changes". */
export const undoSeconds = 60;
/** Se pide justo al cumplirse, sin esperar a la vuelta de cada minuto. */
export function askOrderNoticesSoon() {
  window.setTimeout(() => void askOrderNotices(), (undoSeconds + 3) * 1000);
}
