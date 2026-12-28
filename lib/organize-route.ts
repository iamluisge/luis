import { orderStops, placeOf, type Delivery, type Point } from "@/lib/deliveries";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Si prefiere empezar por el más lejos o por el más cerca, guardado en este teléfono. */
export const directionKey = "winkel-route-direction";

/** Decide a quién se le entrega primero y guarda el número de cada entrega. */
export async function organizeRoute(from: Point, farFirst: boolean, list: Delivery[], driver: string | null = null) {
  const supabase = getSupabaseBrowserClient()!;
  // Si solo quedan las del retorno, ya le toca a cada una: se ordenan como las demás.
  const returning = list.every((delivery) => delivery.deferred_at);
  if (returning) await Promise.all(list.map((delivery) => supabase.rpc("defer_delivery", { p_order: delivery.id, p_later: false })));
  const later = returning ? [] : list.filter((delivery) => delivery.deferred_at);
  const mapped = list.filter((delivery) => !later.includes(delivery)).flatMap((delivery) => { const place = placeOf(delivery); return place ? [{ delivery, place }] : []; });
  const order = [
    ...orderStops(from, mapped.map(({ place }) => place), farFirst).map((index) => mapped[index].delivery),
    // Sin provincia no hay cómo ubicarlos: van al final.
    ...list.filter((delivery) => !placeOf(delivery) && !later.includes(delivery)),
    ...later,
  ];
  const { error } = await supabase.rpc("save_route", { p_orders: order.map((delivery) => delivery.id), p_driver: driver });
  if (error) throw error;
}
