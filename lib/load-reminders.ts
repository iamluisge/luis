import type { DueOrder, RouteToday } from "@/lib/reminders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type Reminders = { due: DueOrder[]; routes: RouteToday[] };

/** A quién toca avisar hoy: apartados por vencer y rutas que se confirman. Para administración y vendedoras. */
export async function loadReminders(): Promise<Reminders> {
  const supabase = getSupabaseBrowserClient()!;
  const [{ data: due, error }, { data: routes, error: routesError }] = await Promise.all([supabase.rpc("due_orders"), supabase.rpc("preparing_today")]);
  if (error || routesError) throw error ?? routesError;
  return { due: due as DueOrder[], routes: routes as RouteToday[] };
}
