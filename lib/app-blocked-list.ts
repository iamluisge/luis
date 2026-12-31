import type { SupabaseClient } from "@supabase/supabase-js";

export type BlockedProduct = { id: string; name: string };

/** Los productos que no pueden salir en la aplicación. Null si no se pudo saber. */
export async function readBlocked(client: SupabaseClient): Promise<BlockedProduct[] | null> {
  const { data, error } = await client.rpc("app_blocked_products");
  if (!error) return data as BlockedProduct[];
  // Todavía no se ha ejecutado 20261231040000_app_blocked.sql: no puede haber ninguno marcado.
  if (error.code === "PGRST202") return [];
  console.error("No se pudo saber qué productos no salen en la aplicación.", error);
  return null;
}
