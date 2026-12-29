"use client";

import { useState, type FormEvent } from "react";
import { readImage } from "@/components/idle-sign";
import SignaturePad from "@/components/signature-pad";
import WinkyFigure from "@/components/winky-figure";
import { clock, hoursText } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { money } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Un día desde casa que no se cumplió. "amount" falta si todavía no tiene sueldo puesto. */
export type ShortDay = { day: string; worked: number; missing: number; amount?: number };
/** El rato que no contó porque no le contestó a Winky. */
export type Away = { id: string; since: string; returned: string; minutes: number };

/** Al entrar otro día: cuánto trabajó, cuánto le faltó y cuánto se le descuenta. No se quita hasta que firma. */
export function RemoteSign({ days, onSigned }: { days: ShortDay[]; onSigned: () => void }) {
  const [signature, setSignature] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const missing = days.reduce((sum, day) => sum + day.missing, 0);
  const amount = days.reduce((sum, day) => sum + (day.amount ?? 0), 0);

  async function sign(event: FormEvent) {
    event.preventDefault();
    if (!signature) return setErrorMessage("Falta tu firma.");
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await getSupabaseBrowserClient()!.rpc("staff_remote_sign", { p_days: days.map((day) => day.day), p_signature: await readImage(signature) });
      // Si ya lo firmó en otro equipo, aquí no queda nada pendiente.
      if (error && !error.message.includes("NOT_FOUND")) throw error;
      onSigned();
    } catch (error) {
      console.error("No se pudo guardar la firma.", error);
      setErrorMessage("No se pudo guardar tu firma. Revisa tu conexión e inténtalo otra vez.");
      setBusy(false);
    }
  }

  return (
    <div className="staff-dialog">
      <form className="idle-owed" role="dialog" aria-modal="true" aria-labelledby="remote-sign-title" onSubmit={(event) => void sign(event)}>
        <WinkyFigure talking={false} quiet />
        <h2 id="remote-sign-title">No cumpliste tu horario. Te faltó:</h2>
        <strong>{hoursText(missing)}</strong>
        <ul className="remote-days">
          {days.map((day) => <li key={day.day}><b>{longDay(day.day)}</b><span>{day.worked > 0 ? `Trabajaste ${hoursText(day.worked)}` : "No trabajaste"}</span><span>Faltó {hoursText(day.missing)}</span></li>)}
        </ul>
        <p>Ese tiempo se te va a descontar de tu sueldo{amount > 0 && `: ${money(amount)}`}. Puedes reponerlo otro día de esta misma quincena, después de cumplir la meta de ese día.</p>
        <SignaturePad label="Tu firma: vi este aviso" onChange={setSignature} />
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Firmar y continuar"}</button>
      </form>
    </div>
  );
}

/** Al volver a entrar el mismo día: el rato que no le contó. */
export function RemoteAway({ away, onSeen }: { away: Away; onSeen: () => void }) {
  function seen() {
    void getSupabaseBrowserClient()!.rpc("staff_away_seen", { p_id: away.id }).then(({ error }) => { if (error) console.error("No se pudo guardar que vio el aviso.", error); });
    onSeen();
  }
  return (
    <div className="staff-dialog">
      <div className="idle-owed" role="dialog" aria-modal="true" aria-labelledby="remote-away-title">
        <WinkyFigure talking={false} quiet />
        <h2 id="remote-away-title">Perdiste este tiempo:</h2>
        <strong>{hoursText(away.minutes)}</strong>
        <p>Desde las {clock(away.since)} no hubo actividad y a las {clock(away.returned)} volviste a entrar. Ese tiempo no te cuenta: repónlo hoy para llegar a tu meta, o se te descuenta.</p>
        <button className="staff-button" type="button" autoFocus onClick={seen}>Entendido</button>
      </div>
    </div>
  );
}
