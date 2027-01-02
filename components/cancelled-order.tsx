"use client";

import { useEffect, useState } from "react";
import { reactivationDeposit } from "@/components/code-cancelled";
import DangerSign from "@/components/danger-sign";
import { arriveAndTalk, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyStage from "@/components/winky-stage";
import { reportBackground } from "@/lib/background-error";
import { strikeReason } from "@/lib/customer-alert";
import type { Language, Translate } from "@/lib/i18n";
import { mineChanged } from "@/lib/live-store";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Cancelled = { numbers: number[]; total: number };

/** La tienda le canceló un pedido: llega Winky de policía con la sirena y se lo dice, una sola vez. Lo mismo le llega por WhatsApp y por correo. Al tercero sale cancelled-gate.tsx. */
export default function CancelledOrder({ hidden, language, t }: { hidden: boolean; language: Language; t: Translate }) {
  const [cancelled, setCancelled] = useState<Cancelled | null>(null);
  const [seen, setSeen] = useState(false);
  /** Terminó de hablar, o no se pudo oír: ya sale el botón. */
  const [told, setTold] = useState(false);
  const { talking, say, hush, audible } = useWinkyVoice(true);

  useEffect(() => {
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const { data, error } = await getSupabaseBrowserClient()!.rpc("my_cancelled_orders");
      // Pregunta cada minuto: si es lo mismo, Winky no empieza otra vez.
      if (!error) setCancelled((now) => JSON.stringify(now) === JSON.stringify(data) ? now : data as Cancelled | null);
      // PGRST202: falta instalar 20270101070000_cancelled_order_notice.sql.
      else if (error.code !== "PGRST202") reportBackground("No se pudo saber si le cancelaron un pedido.", error);
    };
    const back = () => void look();
    back();
    const timer = window.setInterval(back, 60_000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener(mineChanged, back);
    return () => { window.clearInterval(timer); window.removeEventListener(mineChanged, back); document.removeEventListener("visibilitychange", back); };
  }, []);

  const waiting = cancelled !== null && !hidden;
  const second = (cancelled?.total ?? 1) > 1;
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    setSeen(false);
    setTold(false);
    arriveAndTalk({ arrival: "policia", sound: "/alarma.wav", patience: 1_000, voice: () => fetchVoice({ strike: second ? 2 : 1, language }), active: () => active, audible, say, show: () => { setSeen(true); navigator.vibrate?.([220, 90, 220, 90, 600]); } })
      .catch((error: unknown) => console.warn("No se pudo oír a Winky.", error)).finally(() => { if (active) setTold(true); });
    return () => { active = false; hush(); };
  }, [audible, cancelled, hush, language, say, second, waiting]);

  async function close(numbers: number[]) {
    setCancelled(null);
    const { error } = await getSupabaseBrowserClient()!.rpc("seen_cancelled_orders", { p_numbers: numbers });
    if (error) reportBackground("No se pudo anotar que vio el pedido cancelado.", error);
  }

  if (!waiting || !seen) return null;
  const { numbers, total } = cancelled;
  return (
    <WinkyStage arrival="policia" talking={talking} done={told} color="#c4001f" title={t(numbers.length > 1 ? "¡Alto! Pedidos cancelados" : "¡Alto! Pedido cancelado")} text={t(strikeReason)}
      list={<div className="order-alert">
        <span className="order-alert-sign"><DangerSign /></span>
        <strong>N.º {numbers.join(", ")}</strong>
        <div className="order-alert-count" role="img" aria-label={t("{total} de 3 pedidos cancelados", { total })}>{[1, 2, 3].map((step) => <i key={step} className={step <= total ? "is-on" : undefined}>{step <= total ? "✕" : step}</i>)}</div>
        <p>{t("Al tercero se cancela tu código. Reactivarlo cuesta RD{amount}.", { amount: `$${reactivationDeposit}` })}</p>
      </div>}>
      <button className="is-main" type="button" autoFocus onClick={() => void close(numbers)}>{t("Entendido")}</button>
    </WinkyStage>
  );
}
