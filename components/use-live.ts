import { useEffect, useRef } from "react";
import { restAfter } from "@/lib/gentle-loop";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Las partes del sistema que avisan cuando algo cambia. Qué tabla va en cada una lo dice la base de datos. */
type Area = "orders" | "deliveries" | "products" | "customers" | "messages" | "staff" | "settings";
type Marks = Partial<Record<Area, string>>;

/** Tras un tropiezo de la conexión. */
const retryMs = 20_000;
/** Sin conexión, o si a la base de datos le falta el paso, se pregunta con más calma. */
const calmMs = 60_000;
const watchers = new Set<() => void>();
let marks: Marks | null = null;
let timer: number | undefined;
let asking = false;

async function ask() {
  window.clearTimeout(timer);
  if (asking || watchers.size === 0) return;
  let next = restAfter(0);
  // Con la página en otra pestaña no se gasta nada: al volver se pregunta enseguida.
  if (!document.hidden) {
    asking = true;
    const start = Date.now();
    try {
      const { data, error } = await getSupabaseBrowserClient()!.rpc("panel_pulse");
      if (error) {
        next = error.code ? calmMs : retryMs;
        console.warn("No se pudo saber si hay algo nuevo.", error.message);
      } else {
        marks = data as Marks;
        watchers.forEach((look) => look());
        next = restAfter(Date.now() - start);
      }
    } catch (error) {
      next = retryMs;
      console.warn("No se pudo saber si hay algo nuevo.", error);
    }
    asking = false;
  }
  window.clearTimeout(timer);
  if (watchers.size > 0) timer = window.setTimeout(() => void ask(), next);
}
const returned = () => { if (!document.hidden) void ask(); };

/**
 * Vuelve a pedir los datos de la pantalla cuando algo de esas partes cambió, sin recargar la página.
 * "gap": segundos que deja pasar entre una vez y otra, para lo que pesa. "load" recibe cómo saber si lo que pidió todavía vale.
 */
export function useLive(areas: Area[], load: (isCurrent: () => boolean) => unknown, { on = true, gap = 0 }: { on?: boolean; gap?: number } = {}) {
  const latest = useRef(load);
  latest.current = load;
  const key = areas.join();
  useEffect(() => {
    if (!on) return;
    const markOf = () => marks && key.split(",").map((area) => marks![area as Area] ?? "").join("|");
    let seen = markOf();
    let at = Date.now();
    let waiting: number | undefined;
    let active = true;
    const reload = () => {
      waiting = undefined;
      at = Date.now();
      const current = latest.current;
      void current(() => active && latest.current === current);
    };
    const look = () => {
      const now = markOf();
      const changed = seen !== null && now !== seen;
      seen = now;
      if (changed && waiting === undefined) waiting = window.setTimeout(reload, Math.max(0, at + gap * 1000 - Date.now()));
    };
    watchers.add(look);
    if (watchers.size === 1) {
      document.addEventListener("visibilitychange", returned);
      void ask();
    }
    return () => {
      active = false;
      window.clearTimeout(waiting);
      watchers.delete(look);
      if (watchers.size > 0) return;
      document.removeEventListener("visibilitychange", returned);
      window.clearTimeout(timer);
    };
  }, [gap, key, on]);
}
