"use client";

import { useEffect, useState, type FormEvent } from "react";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import { reportBackground } from "@/lib/background-error";
import { canReadFaces, forgetFace, hasFace, saveFace } from "@/lib/device-face";
import type { Translate } from "@/lib/i18n";
import { isMyPassword, setRememberSession } from "@/lib/supabase-browser";

export const FaceIcon = () => <svg className="face-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.500v1M15 9.500v1M12 9.500v3.500h-1M9 15.500c1.800 1.400 4.200 1.400 6 0" /></svg>;

/** En la cuenta de cada persona: activa o quita la entrada con su rostro en este dispositivo. */
export default function FaceAccess({ email, t }: { email: string; t: Translate }) {
  const [ready, setReady] = useState(false);
  const [active, setActive] = useState(false);
  const [step, setStep] = useState<"" | "password" | "camera">("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  useEffect(() => { setReady(canReadFaces()); setActive(hasFace(email)); }, [email]);
  if (!ready) return null;

  async function check(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    try {
      // Quien encuentre la sesión abierta no puede poner su propia cara.
      if (await isMyPassword(email, password)) setStep("camera");
      else setErrorMessage("La contraseña no es correcta.");
    } catch (error) {
      reportBackground("No se pudo comprobar la contraseña.", error);
      setErrorMessage("No se pudo activar. Inténtalo otra vez.");
    }
    setPassword("");
    setBusy(false);
  }
  function keep(capture: FaceCapture) {
    saveFace(email, capture.descriptor);
    // Sin recordar la sesión no quedaría ninguna cuenta que abrir con el rostro.
    setRememberSession(true);
    setActive(true);
    setStep("");
    setNotice("✓ Activado. Cuando cierres sesión, podrás volver a entrar con tu rostro.");
  }

  return (
    <details className="face-access">
      <summary><FaceIcon /><span>{t("Reconocimiento facial")}</span>{active && <b>{t("Activado")}</b>}</summary>
      <div>
        <p>{t("Entra con tu rostro en este dispositivo, sin escribir la contraseña. Tu rostro se queda guardado aquí: a Winkel no le llega.")}</p>
        {step === "camera" ? <><FaceCamera justLook onCapture={keep} t={t} /><button className="is-light" type="button" onClick={() => setStep("")}>{t("Volver")}</button></>
          : step === "password" ? (
            <form onSubmit={(event) => void check(event)}>
              <label>{t("Confirma tu contraseña")}<input type="password" required autoFocus autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
              <p>{t("Actívalo solo en un dispositivo tuyo.")}</p>
              <button type="submit" disabled={busy}>{t(busy ? "Un momento…" : "Seguir")}</button>
              <button className="is-light" type="button" disabled={busy} onClick={() => { setStep(""); setPassword(""); setErrorMessage(""); }}>{t("Volver")}</button>
            </form>
          ) : <>
            <button type="button" onClick={() => { setNotice(""); setErrorMessage(""); setStep("password"); }}>{t(active ? "Escanear mi rostro otra vez" : "Activar en este dispositivo")}</button>
            {active && <button className="is-light" type="button" onClick={() => { forgetFace(email); setActive(false); setNotice("Quitado de este dispositivo."); }}>{t("Quitar")}</button>}
          </>}
        {notice && <p className="is-good" role="status">{t(notice)}</p>}
        {errorMessage && <p className="is-bad" role="alert">{t(errorMessage)}</p>}
      </div>
    </details>
  );
}
