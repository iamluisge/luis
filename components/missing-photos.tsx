"use client";

import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type SavedPhoto = { color: string; url: string };

const pathOf = (url: string) => decodeURIComponent(url.split("/product-images/")[1] ?? "");

/** Las fotos que el producto tiene anotadas pero cuyo archivo ya no está: en la web salen vacías. Aquí se suben otra vez, en su mismo lugar. */
export default function MissingPhotos({ photos }: { photos: SavedPhoto[] }) {
  const [missing, setMissing] = useState<SavedPhoto[]>([]);
  const [restored, setRestored] = useState(0);
  const [sending, setSending] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;
    // Sin conexión no se sabe si falta: solo cuenta lo que el almacén contesta que no tiene.
    void Promise.all(photos.map((photo) => fetch(photo.url, { method: "HEAD", cache: "no-store" }).then((response) => response.status === 400 || response.status === 404, () => false)))
      .then((lost) => { if (active) setMissing(photos.filter((_, index) => lost[index])); });
    return () => { active = false; };
  }, [photos]);

  async function restore(photo: SavedPhoto, file: File | undefined) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !file) return;
    setSending(photo.url);
    setErrorMessage("");
    const { error } = await supabase.storage.from("product-images").upload(pathOf(photo.url), file, { contentType: file.type, upsert: true });
    setSending("");
    if (error) {
      console.error("No se pudo subir la foto que faltaba.", error);
      return setErrorMessage("No se pudo subir la foto. Inténtalo otra vez.");
    }
    setMissing((current) => current.filter((item) => item.url !== photo.url));
    setRestored((count) => count + 1);
  }

  if (missing.length === 0) return restored > 0 ? <p role="status">✓ Las fotos ya están completas. Ya salen en la página web.</p> : null;
  return (
    <fieldset>
      <legend>{missing.length === 1 ? "Falta 1 foto" : `Faltan ${missing.length} fotos`}</legend>
      <p className="staff-error">Estas fotos se perdieron y no se ven en la página web. Súbelas otra vez, cada una en su color.</p>
      <div className="product-editor-row">
        {missing.map((photo, index) => (
          <label className="staff-field" key={photo.url}>{photo.color || `Foto ${index + 1}`}{sending === photo.url && <small>Subiendo…</small>}
            <input type="file" accept="image/jpeg,image/png,image/webp" disabled={sending !== ""} onChange={(event) => { const file = event.target.files?.[0]; event.target.value = ""; void restore(photo, file); }} />
          </label>
        ))}
      </div>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
    </fieldset>
  );
}
