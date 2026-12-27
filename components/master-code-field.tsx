"use client";

import { useState } from "react";
import BarcodeCamera from "@/components/barcode-camera";

/** El código máster se escribe, se pasa por el lector de mano (que escribe y pulsa Enter) o se lee con la cámara. */
export default function MasterCodeField({ value, onChange, onRead, busy, autoFocus }: { value: string; onChange: (code: string) => void; onRead: (code: string) => void; busy: boolean; autoFocus?: boolean }) {
  const [camera, setCamera] = useState(false);
  const [other, setOther] = useState(false);

  function read(code: string) {
    // El de un artículo o un paquete es más largo: no se manda, para no gastar un intento.
    if (!/^\d{6,10}$/.test(code)) return setOther(true);
    setCamera(false);
    onRead(code);
  }

  return (
    <>
      <label className="staff-field">Código máster: pásalo por el lector o escríbelo
        <input autoFocus={autoFocus} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={value} onChange={(event) => onChange(event.target.value.replace(/\D/g, ""))} onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          if (value && !busy) onRead(value);
        }} />
      </label>
      {camera
        ? <BarcodeCamera hint="Apunta a las barras del código máster" result={other ? { good: false, text: "Ese no es el código máster" } : null} onCode={read} onClose={() => setCamera(false)} />
        : <button className="staff-button is-light master-camera" type="button" disabled={busy} onClick={() => { setOther(false); setCamera(true); }}>Leer con la cámara</button>}
    </>
  );
}
