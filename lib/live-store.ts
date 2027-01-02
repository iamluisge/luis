"use client";

import type { RealtimeChannel } from "@supabase/supabase-js";
import { useEffect, useRef } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/**
 * La tienda al día sin recargar la página. La base de datos avisa en el momento en que algo cambia, y solo se pide lo que cambió:
 * preguntar cada segundo desde cada teléfono gastaría los datos del cliente y pondría lenta la tienda.
 */
export type StoreChange = { /** Los productos que cambiaron; null, puede ser cualquiera. */ ids: string[] | null; /** La misma para todos los que recibieron el aviso: comparten una sola respuesta. */ version: string };

/** Su apartado, su pedido o su cuenta cambiaron. */
export const mineChanged = "winkel-mine";

/** Lo que se junta antes de pedir: nunca más de una vez por segundo. */
const gapMs = 1_000;
/** Un cambio suele llegar en varios avisos seguidos. */
const settleMs = 150;
/** Mientras no haya conexión para los avisos. */
const calmMs = 60_000;
/** Por si se perdió alguno, y para lo que cambia por la hora: ofertas que empiezan, «Nuevo»… */
const reviewMs = 10 * 60_000;
const mostIds = 20;

/** La hora en tramos de 5 segundos: quienes piden a la vez reciben la misma copia. */
export const sharedMoment = () => String(Math.floor(Date.now() / 5_000));

/** Llama a "load" con lo que cambió, una a la vez. Si falla, se pide todo en la próxima vuelta. Mientras "on" sea falso se va juntando. */
export function useLiveStore(load: (change: StoreChange) => Promise<boolean>, on: boolean) {
  const latest = useRef(load);
  latest.current = load;
  const ready = useRef(on);
  ready.current = on;
  const wake = useRef<() => void>(() => undefined);
  useEffect(() => { if (on) wake.current(); }, [on]);

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    let channel: RealtimeChannel | undefined;
    let timer: number | undefined;
    let busy = false;
    let joined = false;
    let joinedBefore = false;
    let at = Date.now();
    let reviewed = Date.now();
    let waiting: { ids: Set<string> | null; version: string } | null = null;

    const flush = async () => {
      timer = undefined;
      // Con la página en otra pestaña no se gasta nada: al volver se pide lo que se juntó.
      if (!waiting || busy || !ready.current || document.hidden) return;
      const { ids, version } = waiting;
      waiting = null;
      busy = true;
      at = Date.now();
      if (!ids) reviewed = at;
      const done = await latest.current({ ids: ids && [...ids], version }).catch((error: unknown) => { console.warn("No se pudo poner al día la tienda.", error); return false; });
      busy = false;
      if (!active) return;
      if (!done) reviewed = Date.now() - reviewMs + calmMs / 4;
      plan();
    };
    const plan = () => {
      if (waiting && timer === undefined) timer = window.setTimeout(() => void flush(), Math.max(settleMs, at + gapMs - Date.now()));
    };
    const add = (ids: string[] | null, version: string) => {
      const both = ids && (!waiting || waiting.ids) ? new Set([...waiting?.ids ?? [], ...ids]) : null;
      waiting = { ids: both && both.size <= mostIds ? both : null, version };
      plan();
    };
    wake.current = plan;

    const review = () => {
      if (!document.hidden && Date.now() - reviewed >= (joined ? reviewMs : calmMs)) add(null, sharedMoment());
    };
    const timerReview = window.setInterval(review, 15_000);
    const returned = () => { if (!document.hidden) { review(); plan(); } };
    document.addEventListener("visibilitychange", returned);

    void supabase.realtime.setAuth().then(() => {
      if (!active) return;
      channel = supabase.channel("tienda", { config: { private: true } })
        .on("broadcast", { event: "productos" }, ({ payload }) => {
          const { ids, v } = (payload ?? {}) as { ids?: unknown; v?: unknown };
          add(Array.isArray(ids) ? ids.filter((id) => typeof id === "string") : null, typeof v === "string" ? v : sharedMoment());
        })
        .subscribe((status) => {
          const now = status === "SUBSCRIBED";
          // Lo que cambió mientras no había conexión no llegó.
          if (now && !joined && joinedBefore) add(null, sharedMoment());
          joined = now;
          joinedBefore ||= now;
        });
    }).catch((error: unknown) => console.warn("La tienda se pondrá al día cada minuto.", error));

    return () => {
      active = false;
      window.clearTimeout(timer);
      window.clearInterval(timerReview);
      document.removeEventListener("visibilitychange", returned);
      if (channel) void supabase.removeChannel(channel);
    };
  }, []);
}

/** Avisa con "mineChanged" cuando cambia algo del cliente que entró con su cuenta. */
export function useLiveAccount(userId: string | null) {
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !userId) return;
    let active = true;
    let channel: RealtimeChannel | undefined;
    let timer: number | undefined;
    let joinedBefore = false;
    let at = 0;
    const tell = () => {
      timer ??= window.setTimeout(() => { timer = undefined; at = Date.now(); window.dispatchEvent(new Event(mineChanged)); }, Math.max(400, at + gapMs - Date.now()));
    };
    void supabase.realtime.setAuth().then(() => {
      if (!active) return;
      channel = supabase.channel(`cliente:${userId}`, { config: { private: true } })
        .on("broadcast", { event: "cambio" }, tell)
        .subscribe((status) => {
          if (status !== "SUBSCRIBED") return;
          if (joinedBefore) tell();
          joinedBefore = true;
        });
    }).catch((error: unknown) => console.warn("Los cambios de la cuenta se verán al volver a entrar.", error));
    return () => {
      active = false;
      window.clearTimeout(timer);
      if (channel) void supabase.removeChannel(channel);
    };
  }, [userId]);
}

/** Vuelve a pedir algo del cliente cuando cambia, si la pantalla está abierta. */
export function useMineChanged(load: () => unknown, on = true) {
  const latest = useRef(load);
  latest.current = load;
  useEffect(() => {
    if (!on) return;
    const look = () => void latest.current();
    window.addEventListener(mineChanged, look);
    return () => window.removeEventListener(mineChanged, look);
  }, [on]);
}

/** Cambia en la lista solo los productos pedidos: los que no llegaron ya no están a la vista, y los nuevos van primero. */
export function mergeProducts<Item extends { id: string }>(current: Item[], asked: string[], fresh: Item[]) {
  const byId = new Map(fresh.map((item) => [item.id, item]));
  const known = new Set(current.map((item) => item.id));
  return [...fresh.filter((item) => !known.has(item.id)), ...current.flatMap((item) => asked.includes(item.id) ? byId.get(item.id) ?? [] : item)];
}
