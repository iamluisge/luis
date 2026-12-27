"use client";

import { createClient } from "@supabase/supabase-js";
import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { ProfilePhotoButton, useProfilePhoto } from "@/components/profile-photo";
import { useWinkyVoice } from "@/components/use-winky-voice";
import { translate } from "@/lib/i18n";
import { staffRoleNames, usernameOf, type StaffRole } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const t = (text: string) => translate("es", text);
const Icon = ({ path }: { path: string }) => <svg className="staff-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={path} /></svg>;

/** Comprueba la contraseña aparte, sin tocar la sesión abierta. */
async function isMyPassword(email: string, password: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const checker = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "winkel-comprobar" } });
  const { error } = await checker.auth.signInWithPassword({ email, password });
  if (!error) await checker.auth.signOut({ scope: "local" });
  else if (error.code !== "invalid_credentials") throw error;
  return !error;
}

/** Mi usuario: la foto, la contraseña, la voz de Winky y salir. */
export default function StaffAccount({ staff, email, onSignOut }: { staff: { id: string; name: string; role: StaffRole }; email: string; onSignOut: () => void }) {
  const [open, setOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const [again, setAgain] = useState("");
  const [visible, setVisible] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const boxRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const profilePhoto = useProfilePhoto(staff.id);
  const { muted, toggleMuted } = useWinkyVoice();

  function closeForm() {
    setChanging(false);
    setCurrent("");
    setNext("");
    setAgain("");
    setVisible(false);
    setErrorMessage("");
  }

  useEffect(() => {
    if (!open) return;
    const outside = (event: PointerEvent) => { if (!boxRef.current?.contains(event.target as Node)) setOpen(false); };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    };
    window.addEventListener("pointerdown", outside);
    window.addEventListener("keydown", escape);
    return () => {
      window.removeEventListener("pointerdown", outside);
      window.removeEventListener("keydown", escape);
    };
  }, [open]);

  async function changePassword(event: FormEvent) {
    event.preventDefault();
    setErrorMessage("");
    if (next !== again) return setErrorMessage("Las dos contraseñas nuevas no son iguales.");
    if (next === current) return setErrorMessage("La contraseña nueva tiene que ser distinta a la de ahora.");
    setBusy(true);
    try {
      if (!await isMyPassword(email, current)) return setErrorMessage("La contraseña de ahora no es correcta.");
      const { error } = await getSupabaseBrowserClient()!.auth.updateUser({ password: next });
      if (error) throw error;
      closeForm();
      setNotice("✓ Tu contraseña cambió. Úsala la próxima vez que entres.");
    } catch (error) {
      console.error("No se pudo cambiar la contraseña.", error);
      const code = (error as { code?: string }).code;
      setErrorMessage(code === "weak_password" ? "Esa contraseña es muy fácil de adivinar. Prueba con otra." : code === "over_request_rate_limit" ? "Lo intentaste muchas veces. Espera unos minutos." : "No se pudo cambiar la contraseña. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  const type = visible ? "text" : "password";
  return (
    <div className="staff-account" ref={boxRef}>
      <button ref={buttonRef} className="staff-account-button" type="button" aria-haspopup="dialog" aria-expanded={open} aria-label="Mi usuario" title="Mi usuario" onClick={() => { setOpen(!open); setNotice(""); closeForm(); }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {profilePhoto.photo ? <img className="staff-avatar" src={profilePhoto.photo} alt="" /> : <Image className="staff-avatar" src="/winkel-sello.png" alt="" width={38} height={38} />}
        <span className="staff-user"><strong>{staff.name}</strong><small>{staffRoleNames[staff.role]}</small></span>
        <Icon path="m6 9 6 6 6-6" />
      </button>
      {open && (
        <section className="staff-account-panel" role="dialog" aria-label="Mi usuario">
          <header>
            <ProfilePhotoButton {...profilePhoto} initial={staff.name.trim().charAt(0).toLocaleUpperCase("es") || "W"} t={t} />
            <div><h2>{staff.name}</h2><p>{staffRoleNames[staff.role]}</p><small>{usernameOf(email) ? `Usuario: ${usernameOf(email)}` : email}</small></div>
          </header>
          {notice && <p className="staff-account-notice" role="status">{notice}</p>}
          {changing ? (
            <form onSubmit={(event) => void changePassword(event)}>
              <h3>Cambiar contraseña</h3>
              <label className="staff-field">Contraseña de ahora<input type={type} required autoFocus autoComplete="current-password" value={current} onChange={(event) => setCurrent(event.target.value)} /></label>
              <label className="staff-field">Contraseña nueva<input type={type} required minLength={8} maxLength={72} autoComplete="new-password" placeholder="Mínimo 8 caracteres" value={next} onChange={(event) => setNext(event.target.value)} /></label>
              <label className="staff-field">Repite la contraseña nueva<input type={type} required minLength={8} maxLength={72} autoComplete="new-password" value={again} onChange={(event) => setAgain(event.target.value)} /></label>
              <label className="staff-account-check"><input type="checkbox" checked={visible} onChange={(event) => setVisible(event.target.checked)} /> Ver lo que escribo</label>
              {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
              <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={closeForm}>Volver</button></div>
            </form>
          ) : (
            <ul>
              <li><button type="button" onClick={() => { setNotice(""); setChanging(true); }}><Icon path="M6 11h12v9H6ZM9 11V8a3 3 0 0 1 6 0v3M12 15v2" />Cambiar contraseña</button></li>
              <li><button type="button" role="switch" aria-checked={!muted} onClick={toggleMuted}><Icon path={muted ? "M4 9v6h4l5 4V5L8 9H4ZM17 9l5 6M22 9l-5 6" : "M4 9v6h4l5 4V5L8 9H4ZM16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12"} />Voz de Winky<b>{muted ? "Apagada" : "Encendida"}</b></button></li>
              <li><Link href="/admin/novedades" onClick={() => setOpen(false)}><Icon path="M6 16V11a6 6 0 1 1 12 0v5l2 2H4ZM10 21h4" />Mis novedades</Link></li>
              {staff.role !== "delivery" && <li><Link href="/admin/asistencia" onClick={() => setOpen(false)}><Icon path="M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2" />{staff.role === "admin" ? "Asistencia del equipo" : "Mi asistencia"}</Link></li>}
              <li className="is-exit"><button type="button" onClick={onSignOut}><Icon path="M14 4h5v16h-5M4 12h11M11 8l4 4-4 4" />Cerrar sesión</button></li>
            </ul>
          )}
        </section>
      )}
    </div>
  );
}
