"use client";

import { createClient, type PasskeyListItem } from "@supabase/supabase-js";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { faceError, faceLoginReady, rememberFace } from "@/lib/passkeys";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Comprueba la contraseña aparte, sin tocar la sesión abierta. */
export async function isMyPassword(email: string, password: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const checker = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "winkel-comprobar" } });
  const { error } = await checker.auth.signInWithPassword({ email, password });
  if (!error) await checker.auth.signOut({ scope: "local" });
  else if (error.code !== "invalid_credentials") throw error;
  return !error;
}

export const FaceIcon = () => <svg className="face-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M4 8V6a2 2 0 0 1 2-2h2M16 4h2a2 2 0 0 1 2 2v2M20 16v2a2 2 0 0 1-2 2h-2M8 20H6a2 2 0 0 1-2-2v-2M9 9.500v1M15 9.500v1M12 9.500v3.500h-1M9 15.500c1.800 1.400 4.200 1.400 6 0" /></svg>;

/** En la cuenta de cada persona: activa o quita la entrada con su rostro o su huella. */
export default function FaceAccess({ email, t }: { email: string; t: (text: string, values?: Record<string, string | number>) => string }) {
  const [ready, setReady] = useState(false);
  const [keys, setKeys] = useState<PasskeyListItem[]>([]);
  const [adding, setAdding] = useState(false);
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.auth.passkey.list();
    if (error) console.error("No se pudieron cargar los dispositivos con reconocimiento facial.", error);
    else setKeys(data ?? []);
  }, []);
  useEffect(() => {
    let active = true;
    void faceLoginReady().then((can) => {
      if (!active || !can) return;
      setReady(true);
      void load();
    });
    return () => { active = false; };
  }, [load]);
  if (!ready) return null;

  async function add(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      // Quien encuentre la sesión abierta no puede poner su propia cara.
      if (!await isMyPassword(email, password)) return setErrorMessage("La contraseña no es correcta.");
      const { error } = await getSupabaseBrowserClient()!.auth.registerPasskey();
      if (error) throw error;
      rememberFace(true);
      setAdding(false);
      setPassword("");
      setNotice("✓ Activado. La próxima vez toca «Entrar con reconocimiento facial».");
      await load();
    } catch (error) {
      console.error("No se pudo activar el reconocimiento facial.", error);
      setErrorMessage(faceError(error, false));
    } finally {
      setBusy(false);
    }
  }

  async function remove(key: PasskeyListItem) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.auth.passkey.delete({ passkeyId: key.id });
    if (error) {
      console.error("No se pudo quitar el reconocimiento facial.", error);
      setErrorMessage("No se pudo quitar. Inténtalo otra vez.");
    } else {
      rememberFace(false);
      setNotice("Quitado: con ese dispositivo ya no se entra sin contraseña.");
      await load();
    }
    setBusy(false);
  }

  const day = (date: string) => new Intl.DateTimeFormat("es-DO", { timeZone: "America/Santo_Domingo", day: "numeric", month: "numeric", year: "numeric" }).format(new Date(date));
  return (
    <details className="face-access">
      <summary><FaceIcon /><span>{t("Reconocimiento facial")}</span>{keys.length > 0 && <b>{t("Activado")}</b>}</summary>
      <div>
        <p>{t("Entra con tu cara o tu huella, sin escribir la contraseña. Usa el Face ID o el lector de tu propio dispositivo: Winkel no guarda tu cara.")}</p>
        {keys.length > 0 && <ul>{keys.map((key) => <li key={key.id}><span><strong>{key.friendly_name || t("Mi dispositivo")}</strong><small>{t("Activado el {day}", { day: day(key.created_at) })}</small></span><button type="button" disabled={busy} onClick={() => void remove(key)}>{t("Quitar")}</button></li>)}</ul>}
        {adding ? (
          <form onSubmit={(event) => void add(event)}>
            <label>{t("Confirma tu contraseña")}<input type="password" required autoFocus autoComplete="current-password" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            <p>{t("Actívalo solo en un dispositivo tuyo: quien pueda desbloquearlo podrá entrar a tu cuenta.")}</p>
            <button type="submit" disabled={busy}>{t(busy ? "Un momento…" : "Activar ahora")}</button>
            <button className="is-light" type="button" disabled={busy} onClick={() => { setAdding(false); setPassword(""); setErrorMessage(""); }}>{t("Volver")}</button>
          </form>
        ) : <button type="button" onClick={() => { setNotice(""); setErrorMessage(""); setAdding(true); }}>{t(keys.length > 0 ? "Activar en este dispositivo también" : "Activar en este dispositivo")}</button>}
        {notice && <p className="is-good" role="status">{t(notice)}</p>}
        {errorMessage && <p className="is-bad" role="alert">{t(errorMessage)}</p>}
      </div>
    </details>
  );
}
