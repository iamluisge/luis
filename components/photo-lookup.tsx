"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import PhotoScan from "@/components/photo-scan";
import { reportBackground } from "@/lib/background-error";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Productos encontrados, del más al menos parecido. "photo" es el color o diseño cuando la foto es la misma de la tienda. */
export type PhotoMatches = { ids: string[]; exactIds: string[]; photo: { id: string; color: string } | null };

/** Sube, toma o pega la foto que mandó un cliente y busca qué artículo es, también entre los que no salen en la web. */
export default function PhotoLookup({ onFound, sellable = false, disabled = false, pasteable = true }: { onFound: (matches: PhotoMatches | null) => void; /** Solo entre lo que se puede poner en un pedido. */ sellable?: boolean; disabled?: boolean; /** Falso cuando hay otro buscador en la pantalla: lo pegado va a uno solo. */ pasteable?: boolean }) {
  const [preview, setPreview] = useState<string | null>(null);
  const [searching, setSearching] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const cameraRef = useRef<HTMLInputElement>(null);
  const lastSearch = useRef(0);
  const notify = useRef(onFound);
  notify.current = onFound;

  const search = useCallback(async (file: File) => {
    const turn = ++lastSearch.current;
    setPreview((current) => { if (current) URL.revokeObjectURL(current); return URL.createObjectURL(file); });
    setSearching(true);
    setErrorMessage("");
    notify.current(null);
    try {
      const body = new FormData();
      body.append("image", await compressPhoto(file), "winkel-search.jpg");
      if (sellable) body.append("sellable", "1");
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/product-image-search", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body });
      const result = await response.json().catch(() => null) as { productIds?: string[]; exactIds?: string[]; photo?: PhotoMatches["photo"]; error?: string } | null;
      if (turn !== lastSearch.current) return;
      if (!response.ok || !result?.productIds) throw new Error(result?.error ?? "No pudimos analizar la foto. Inténtalo otra vez.");
      notify.current({ ids: result.productIds, exactIds: result.exactIds ?? [], photo: result.photo ?? null });
    } catch (error) {
      if (turn !== lastSearch.current) return;
      reportBackground("No se pudo buscar por foto.", error);
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) ? error.message : "No hay conexión. Inténtalo otra vez.");
    }
    setSearching(false);
  }, [sellable]);

  // En la computadora, la foto se copia en WhatsApp y se pega aquí con Ctrl + V.
  useEffect(() => {
    if (disabled || !pasteable) return;
    const paste = (event: ClipboardEvent) => {
      const file = [...(event.clipboardData?.files ?? [])].find((item) => item.type.startsWith("image/"));
      if (!file) return;
      event.preventDefault();
      void search(file);
    };
    window.addEventListener("paste", paste);
    return () => window.removeEventListener("paste", paste);
  }, [disabled, pasteable, search]);

  function clear() {
    lastSearch.current += 1;
    setPreview(null);
    setSearching(false);
    setErrorMessage("");
    onFound(null);
  }

  if (searching && preview) return <PhotoScan src={preview} onCancel={clear} />;
  return (
    <div className="photo-lookup">
      <strong>Buscar por foto</strong>
      <button className="staff-button is-light photo-lookup-camera" type="button" disabled={disabled} onClick={() => cameraRef.current?.click()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></svg>
        Tomar foto
      </button>
      <button className="staff-button is-light" type="button" disabled={disabled} onClick={() => inputRef.current?.click()}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 4h16v16H4ZM4 16l5-5 4 4 3-3 4 4M15.5 8.5h.01" /></svg>
        Subir de la galería
      </button>
      {[{ ref: cameraRef, label: "Tomar la foto del artículo", camera: true }, { ref: inputRef, label: "Subir la foto del artículo", camera: false }].map(({ ref, label, camera }) => (
        <input key={label} ref={ref} type="file" accept="image/*" capture={camera ? "environment" : undefined} hidden aria-label={label} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void search(file); }} />
      ))}
      {preview
        ? <span className="photo-lookup-preview"><Image src={preview} alt="Foto que mandó el cliente" width={56} height={56} unoptimized /><button type="button" className="staff-button is-light" onClick={clear}>Quitar</button></span>
        : pasteable && <small>También puedes copiarla en WhatsApp y pegarla aquí con Ctrl + V.</small>}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
    </div>
  );
}
