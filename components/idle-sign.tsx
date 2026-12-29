"use client";

import { useState, type FormEvent } from "react";
import { reasons } from "@/components/idle-watch";
import SignaturePad from "@/components/signature-pad";
import WinkyFigure from "@/components/winky-figure";
import { clock, hoursText } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** El tiempo que no trabajó y que todavía no ha firmado. */
export type Owed = { id: string; day: string; since: string; returned: string; minutes: number };

export const readImage = (file: File) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(file);
});

/** Al volver a entrar: cuánto tiempo estuvo sin trabajar y se le va a descontar. No se quita hasta que firma. */
export default function IdleSign({ owed, onSigned }: { owed: Owed; onSigned: () => void }) {
  const [answer, setAnswer] = useState("");
  const [signature, setSignature] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function sign(event: FormEvent) {
    event.preventDefault();
    if (answer.trim().length < 3) return setErrorMessage("Escribe qué estabas haciendo.");
    if (!signature) return setErrorMessage("Falta tu firma.");
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await getSupabaseBrowserClient()!.rpc("staff_idle_sign", { p_id: owed.id, p_answer: answer, p_signature: await readImage(signature) });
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
      <form className="idle-owed" role="dialog" aria-modal="true" aria-labelledby="idle-owed-title" onSubmit={(event) => void sign(event)}>
        <WinkyFigure talking={false} quiet />
        <h2 id="idle-owed-title">Estuviste sin trabajar este tiempo:</h2>
        <strong>{hoursText(owed.minutes)}</strong>
        <p>El {longDay(owed.day)} no hubo actividad desde las {clock(owed.since)}, no le contestaste a Winky y a las {clock(owed.returned)} volviste a entrar. Este tiempo se te va a descontar de tu sueldo.</p>
        <label className="staff-field">¿Qué estabas haciendo?<input required minLength={3} maxLength={300} list="idle-reasons" value={answer} onChange={(event) => setAnswer(event.target.value)} /></label>
        <datalist id="idle-reasons">{reasons.map((reason) => <option key={reason} value={reason} />)}</datalist>
        <SignaturePad label="Tu firma: vi este aviso" onChange={setSignature} />
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Firmar y continuar"}</button>
      </form>
    </div>
  );
}
