"use client";

import { useEffect, useState } from "react";
import type { PhotoWarning } from "@/lib/repeated-photos";

/** Avisa que la foto ya está en otro producto. Quien registra decide si la deja o la quita. */
export default function PhotoWarningDialog({ warning: { twin, files }, onAccept, onReject }: { warning: PhotoWarning; onAccept: () => void; onReject: () => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const created = URL.createObjectURL(files[0]);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [files]);
  const many = files.length > 1;
  return (
    <div className="staff-dialog">
      <div className="photo-warning" role="alertdialog" aria-modal="true" aria-labelledby="photo-warning-title" aria-describedby="photo-warning-text">
        <h2 id="photo-warning-title">{twin.same ? many ? "⚠️ Estas fotos ya están registradas" : "⚠️ Esta foto ya está registrada" : "⚠️ Este artículo parece estar registrado"}</h2>
        <div className="photo-warning-pair">
          {/* eslint-disable @next/next/no-img-element */}
          <figure>{url && <img src={url} alt="" />}<figcaption>La que subiste</figcaption></figure>
          {twin.url && <figure><img src={twin.url} alt="" /><figcaption>Ya registrada</figcaption></figure>}
          {/* eslint-enable @next/next/no-img-element */}
        </div>
        <p id="photo-warning-text">Está en el producto <strong>{twin.name}</strong>{twin.color && <> (<span>{twin.color}</span>)</>}. <span>¿Quieres registrarla de todas formas?</span></p>
        <div className="staff-form-buttons">
          <button className="staff-button" type="button" onClick={onAccept}>Aceptar</button>
          <button className="staff-button is-light" type="button" autoFocus onClick={onReject}>{many ? "Rechazar y quitar las fotos" : "Rechazar y quitar la foto"}</button>
        </div>
      </div>
    </div>
  );
}
