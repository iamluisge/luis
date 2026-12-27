import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type Rating = { average: number; count: number };
/** Una opinión como la ve cualquiera en la tienda. */
export type Review = { id: string; rating: number; body: string | null; date: string; name: string };
/** Un producto que el cliente ya recibió, con su opinión si la dio. */
export type MyReview = { product_id: string; name: string; rating: number | null; body: string | null };

/** Avisa a toda la página de que cambió una opinión. */
export const reviewsChanged = "winkel-reviews";

/** El promedio de cada producto. Si falla, la tienda sigue igual, sin estrellas. */
export function useRatings() {
  const [ratings, setRatings] = useState<Record<string, Rating>>({});
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const load = () => void supabase.rpc("product_ratings").then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar las estrellas.", error);
      else setRatings(data as Record<string, Rating>);
    });
    load();
    window.addEventListener(reviewsChanged, load);
    return () => window.removeEventListener(reviewsChanged, load);
  }, []);
  return ratings;
}
