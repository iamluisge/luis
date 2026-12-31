"use client";

import { useCallback, useEffect, useRef, useState, type ChangeEvent } from "react";
import { reportBackground } from "@/lib/background-error";
import type { Translate } from "@/lib/i18n";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** La foto de una cuenta: la carga, la cambia y la quita. */
export function useProfilePhoto(accountId: string) {
  const [photo, setPhoto] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const shown = useRef<string | null>(null);

  const show = useCallback((file: Blob | null) => {
    if (shown.current) URL.revokeObjectURL(shown.current);
    shown.current = file && URL.createObjectURL(file);
    setPhoto(shown.current);
  }, []);

  useEffect(() => {
    let active = true;
    void (async () => {
      const photos = getSupabaseBrowserClient()!.storage.from("profile-photos");
      // Se mira primero si hay foto: pedir una que no existe es un error.
      const { data: files } = await photos.list(accountId);
      if (!active || !files?.some((file) => file.name === "perfil.jpg")) return;
      const { data, error } = await photos.download(`${accountId}/perfil.jpg`);
      if (error) reportBackground("No se pudo cargar la foto de perfil.", error);
      else if (active) show(data);
    })();
    return () => {
      active = false;
      show(null);
    };
  }, [accountId, show]);

  async function choose(event: ChangeEvent<HTMLInputElement>) {
    const file = event.target.files?.[0];
    event.target.value = "";
    if (!file) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const small = await compressPhoto(file, 600);
      const { error } = await getSupabaseBrowserClient()!.storage.from("profile-photos").upload(`${accountId}/perfil.jpg`, small, { contentType: "image/jpeg", upsert: true, cacheControl: "0" });
      if (error) {
        console.error("No se pudo guardar la foto de perfil.", error);
        throw new Error("No se pudo guardar tu foto. Inténtalo otra vez.");
      }
      show(small);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo guardar tu foto. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  async function remove() {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.storage.from("profile-photos").remove([`${accountId}/perfil.jpg`]);
    setBusy(false);
    if (error) {
      console.error("No se pudo quitar la foto de perfil.", error);
      return setErrorMessage("No se pudo quitar tu foto. Inténtalo otra vez.");
    }
    show(null);
  }

  return { photo, busy, errorMessage, choose, remove };
}

/** La foto en Mi cuenta. Sin foto, sale la inicial del nombre. */
export default function ProfilePhoto({ accountId, initial, t }: { accountId: string; initial: string; t: Translate }) {
  return <ProfilePhotoButton {...useProfilePhoto(accountId)} initial={initial} t={t} />;
}

export function ProfilePhotoButton({ photo, busy, errorMessage, choose, remove, initial, logo, t }: ReturnType<typeof useProfilePhoto> & { initial: string; /** Lo que sale sin foto, en lugar de la inicial. */ logo?: string; t: Translate }) {
  const inputRef = useRef<HTMLInputElement>(null);
  const label = t(photo ? "Cambiar foto de perfil" : "Subir foto de perfil");
  return (
    <div className="profile-photo">
      <button type="button" disabled={busy} aria-label={label} title={label} onClick={() => inputRef.current?.click()}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {photo ?? logo ? <img src={photo ?? logo} alt="" /> : <span aria-hidden="true">{initial}</span>}
        <span className="profile-photo-camera" aria-hidden="true">{busy ? <span className="account-spinner" /> : <svg viewBox="0 0 24 24"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z" /></svg>}</span>
      </button>
      <input ref={inputRef} type="file" accept="image/*" hidden onChange={(event) => void choose(event)} />
      {photo && <button className="profile-photo-remove" type="button" disabled={busy} onClick={() => void remove()}>{t("Quitar foto")}</button>}
      {errorMessage && <p role="alert">{t(errorMessage)}</p>}
    </div>
  );
}
