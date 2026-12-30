"use client";

import { useEffect, useState } from "react";
import { proofBucket } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Una foto privada: la ven quien la subió y administración. */
export default function ProofPhoto({ path, alt, bucket = proofBucket }: { path: string; alt: string; bucket?: string }) {
  const [url, setUrl] = useState("");
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    void supabase.storage.from(bucket).createSignedUrl(path, 1800).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        console.error("No se pudo abrir la foto.", error);
        setFailed(true);
      } else setUrl(data.signedUrl);
    });
    return () => { active = false; };
  }, [bucket, path]);
  if (failed) return <p className="staff-error" role="alert">No se pudo abrir la foto. Cierra e inténtalo otra vez.</p>;
  if (!url) return <p>Cargando foto…</p>;
  return (
    <a className="proof-photo" href={url} target="_blank" rel="noreferrer" title="Abrir en grande">
      {/* Foto privada con enlace temporal: no pasa por el optimizador de imágenes. */}
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt={alt} />
    </a>
  );
}
