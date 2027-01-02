import { useEffect } from "react";
import { isStaffDevice, isStorePreview } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** En qué parte de la página está. Nunca se dice qué producto mira. */
export type StorePart = "home" | "shop" | "search" | "product" | "favorites" | "cart" | "account" | "register";

const key = "winkel-visita";
const beatMs = 30_000;
function visitor() {
  let id = window.localStorage.getItem(key);
  if (!id) window.localStorage.setItem(key, id = crypto.randomUUID());
  return id;
}
const deviceNow = () => window.sessionStorage.getItem("winkel-en-la-aplicacion") || window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches ? "app"
  : window.matchMedia("(pointer: coarse)").matches || /Mobi|Android|iPhone|iPad/.test(navigator.userAgent) ? "phone" : "computer";

/** Avisa que hay alguien en la página, para la pantalla «En vivo» de administración. Si falla, a quien compra no le afecta. */
export function useStoreHere(part: StorePart, userId?: string | null) {
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || isStorePreview() || (isStaffDevice() && !userId)) return;
    const beat = async () => {
      if (document.hidden) return;
      try {
        const { error } = await supabase.rpc("web_here", { p_visitor: visitor(), p_doing: part, p_device: deviceNow() });
        if (error) console.warn("No se pudo avisar de la visita.", error.message);
      } catch (error) {
        console.warn("No se pudo avisar de la visita.", error);
      }
    };
    // Pasar rápido de una parte a otra cuenta una sola vez.
    const first = window.setTimeout(() => void beat(), 1200);
    const timer = window.setInterval(() => void beat(), beatMs);
    const returned = () => void beat();
    document.addEventListener("visibilitychange", returned);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", returned);
    };
  }, [part, userId]);
}
