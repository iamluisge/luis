"use client";

import { useEffect, useState } from "react";
import { clockTime } from "@/lib/deliveries";
import type { Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Coming = { order_id: string; number: number; driver: string | null; eta_at: string | null };

/** Le dice al cliente en cuánto llega su pedido. Nunca muestra dónde está el delivery. */
export default function Arriving({ t }: { t: Translate }) {
  const [coming, setComing] = useState<Coming[]>([]);
  useEffect(() => {
    let active = true;
    async function look() {
      if (document.visibilityState !== "visible") return;
      const { data, error } = await getSupabaseBrowserClient()!.rpc("my_on_way");
      if (error) console.warn("No se pudo saber si el pedido va de camino.", error);
      else if (active) setComing(data as Coming[]);
    }
    void look();
    const timer = window.setInterval(() => void look(), 60_000);
    document.addEventListener("visibilitychange", look);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, []);

  return coming.map((order) => {
    const minutes = order.eta_at ? Math.round((new Date(order.eta_at).getTime() - Date.now()) / 60_000) : null;
    return (
      <p className="arriving" role="status" key={order.order_id}>
        <span aria-hidden="true">🚚</span>
        <span><strong>{t("Tu pedido N.º {number} va de camino", { number: order.number })}</strong>
          {order.driver && <>{t("Te lo lleva {name}.", { name: order.driver })} </>}
          {minutes !== null && (minutes < 3 ? t("Está por llegar.") : t("Llega en unos {minutes} minutos, cerca de las {time}", { minutes, time: clockTime(order.eta_at!) }))}
        </span>
      </p>
    );
  });
}
