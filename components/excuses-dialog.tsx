"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { clock, hoursText } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Excuse = { id: string; name: string; day: string; since: string; answered_at: string | null; returned_at: string | null; signed: boolean; answer: string | null; minutes: number };

/** Las justificaciones por inactividad, de una en una, para que el administrador principal las acepte o las rechace. */
export default function ExcusesDialog({ onClose, onChanged }: { onClose: () => void; onChanged: () => void }) {
  const [excuses, setExcuses] = useState<Excuse[] | null>(null);
  const [index, setIndex] = useState(0);
  const [signature, setSignature] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const supabase = getSupabaseBrowserClient()!;
    const [pending, all] = await Promise.all([supabase.rpc("pending_excuses"), supabase.rpc("staff_idle_list")]);
    if (pending.error || all.error) {
      console.error("No se pudieron abrir las justificaciones.", pending.error ?? all.error);
      return setErrorMessage("No se pudieron abrir. Ciérralo e inténtalo otra vez.");
    }
    const waiting = new Set((pending.data as { id: string }[]).map(({ id }) => id));
    setExcuses((all.data as Excuse[]).filter(({ id }) => waiting.has(id)));
  }, []);
  useEffect(() => void load(), [load]);

  const current = excuses?.[Math.min(index, excuses.length - 1)];
  const currentId = current?.signed ? current.id : null;
  useEffect(() => {
    let active = true;
    setSignature("");
    if (currentId) void getSupabaseBrowserClient()!.rpc("staff_idle_signature", { p_id: currentId }).then(({ data, error }) => {
      if (error) console.error("No se pudo abrir la firma.", error);
      else if (active && data) setSignature(data as string);
    });
    return () => { active = false; };
  }, [currentId]);

  async function judge(verdict: "forgiven" | "charged") {
    if (!current) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("owner_judge_idle", { p_id: current.id, p_verdict: verdict });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la decisión.", error);
      return setErrorMessage(error.message.includes("PERIOD_PAID") ? "Esa quincena ya está pagada." : "No se pudo guardar. Inténtalo otra vez.");
    }
    setNotice(verdict === "forgiven" ? `Aceptaste la justificación de ${current.name}: no se le descuenta.` : `Rechazaste la justificación de ${current.name}: se le descuenta ese tiempo.`);
    setExcuses((list) => list!.filter(({ id }) => id !== current.id));
    onChanged();
  }

  return (
    <div className="staff-dialog">
      <div className="excuse" role="dialog" aria-modal="true" aria-labelledby="excuse-title">
        <h2 id="excuse-title">{current ? `Justificación de ${current.name}` : "Justificaciones"}</h2>
        {notice && <p className="voucher-good" role="status">{notice}</p>}
        {!excuses && !errorMessage && <p>Cargando…</p>}
        {excuses?.length === 0 && <p>✓ No queda ninguna por decidir.</p>}
        {current && (
          <>
            <blockquote>«{current.answer}»</blockquote>
            <dl>
              <div><dt>Día</dt><dd>{longDay(current.day)}</dd></div>
              <div><dt>Sin trabajar desde</dt><dd>{clock(current.since)}</dd></div>
              {current.returned_at ? <div><dt>Volvió a entrar</dt><dd>{clock(current.returned_at)}</dd></div> : current.answered_at && <div><dt>Contestó</dt><dd>{clock(current.answered_at)}</dd></div>}
              <div><dt>Descuento</dt><dd>{current.minutes > 0 ? hoursText(current.minutes) : "Ninguno por ahora: contestó a tiempo"}</dd></div>
            </dl>
            {signature && <figure><Image className="idle-signature" src={signature} alt={`Firma de ${current.name}`} width={800} height={360} unoptimized /><figcaption>Su firma</figcaption></figure>}
            <p>Si la aceptas, no se le descuenta. Si la rechazas, se le descuenta desde que dejó de trabajar.</p>
          </>
        )}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {current && <div className="excuse-choice"><button className="is-yes" type="button" disabled={busy} onClick={() => void judge("forgiven")}>✓ Aceptar</button><button className="is-no" type="button" disabled={busy} onClick={() => void judge("charged")}>✕ Rechazar</button></div>}
        <div className="staff-form-buttons">
          {excuses && excuses.length > 1 && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setNotice(""); setErrorMessage(""); setIndex((Math.min(index, excuses.length - 1) + 1) % excuses.length); }}>Ver la siguiente ({Math.min(index, excuses.length - 1) + 1} de {excuses.length})</button>}
          <button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>{current ? "Decidir después" : "Cerrar"}</button>
        </div>
      </div>
    </div>
  );
}
