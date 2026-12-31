"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyStage from "@/components/winky-stage";
import { reportBackground } from "@/lib/background-error";
import { chosenLanguage } from "@/lib/language";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { arrivalMs } from "@/lib/winky-arrivals";
import { lockVoice } from "@/lib/winky-audio";

export type CancelledCode = "cancelled" | "permanent";
/** Lo que cuesta activar un código. Está también en la base de datos: code_deposits. */
export const reactivationDeposit = 390;

/** A quien le va a vender a un cliente con el código cancelado, sea vendedora o administración: llega Winky de policía con la sirena. El cliente ve cancelled-gate.tsx. */
export default function CodeCancelled({ status, customer, customerId, code, reason, onClose, onPaid }: { status: CancelledCode; customer: string; customerId: string; code: string; reason?: string | null; onClose: () => void; /** El cliente ya depositó: se sube su comprobante. */ onPaid: () => void }) {
  const permanent = status === "permanent";
  const { talking, say, hush, audible } = useWinkyVoice();
  /** Los botones salen con el cuadro: un Enter dado mientras Winky llega no puede cerrarlo sin que se vea. */
  const [landed, setLanded] = useState(false);
  /** Ya mandó el depósito y falta confirmarlo. */
  const [paid, setPaid] = useState(false);
  const isAdmin = useStaff().role === "admin";

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("pending_code_deposits").then(({ data, error }) => {
      if (error) reportBackground("No se pudo saber si ya depositó.", error);
      else if (active) setPaid((data as string[]).includes(customerId));
    });
    return () => { active = false; };
  }, [customerId]);

  useEffect(() => {
    let active = true;
    const timer = window.setTimeout(() => setLanded(true), arrivalMs("policia"));
    async function speak() {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const voice = fetchVoice({ cancelled: status, language: chosenLanguage() }, data.session?.access_token);
      voice.catch(() => {});
      let screamed = false;
      while (active) {
        await audible();
        if (!active) return;
        try {
          // La sirena suena aunque la voz no esté lista o falle.
          if (!screamed) {
            navigator.vibrate?.([220, 90, 220, 90, 600]);
            screamed = await say([{ sound: true, source: "/alarma.wav" }]);
            if (!screamed) return;
          }
          await say([bark, { source: voice }]);
          return;
        } catch (error) {
          // El navegador le quitó la voz: vuelve a intentarlo con el próximo toque.
          if (!(error instanceof DOMException && error.name === "NotAllowedError")) throw error;
          lockVoice();
        }
      }
    }
    speak().catch((error: unknown) => console.warn("No se pudo oír la alerta.", error));
    return () => { active = false; window.clearTimeout(timer); hush(); };
  }, [audible, hush, say, status]);

  return (
    <WinkyStage arrival="policia" talking={talking} done={landed} color="#c4001f" title={permanent ? "🚨 Código cancelado para siempre" : "🚨 ¡Alto! Código cancelado"} text="No se le pueden hacer apartados ni pedidos a este cliente."
      list={<ul>
        <li><span><strong>{customer} · {code}</strong>{reason}</span></li>
        <li><span>{permanent ? "Este código no puede reactivarse." : paid ? "Su depósito ya se envió. El código se activa cuando administración lo confirme." : <>Se reactiva solo si deposita <b>RD${reactivationDeposit}</b> y administración confirma el pago.</>}</span></li>
      </ul>}>
      {!permanent && !paid && <button className="is-main is-pay" type="button" onClick={onPaid}>💵 Ya depositó: subir el pago</button>}
      {paid && isAdmin && <Link className="is-main is-pay" href="/admin/pagos">Confirmar el pago</Link>}
      <button className={permanent || (paid && !isAdmin) ? "is-main" : undefined} type="button" autoFocus onClick={onClose}>Entendido</button>
    </WinkyStage>
  );
}
