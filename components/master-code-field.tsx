"use client";

import { useEffect, useRef, useState } from "react";
import BarcodeCamera from "@/components/barcode-camera";

/** El lector escribe todos los números de golpe; a mano nadie va tan rápido. */
const scannerGap = 70;
const isCode = (code: string) => /^\d{6,10}$/.test(code);

/** El código máster se escribe, se lee con la cámara o se pasa por el lector de mano: ese pasa solo, sin escribir los números ni pulsar nada, esté donde esté el cursor. */
export default function MasterCodeField({ value, onChange, onRead, busy, autoFocus }: { value: string; onChange: (code: string) => void; onRead: (code: string) => void; busy: boolean; autoFocus?: boolean }) {
  const [camera, setCamera] = useState(false);
  const [other, setOther] = useState(false);
  const inputRef = useRef<HTMLInputElement>(null);

  function read(code: string) {
    // El de un artículo o un paquete es más largo: no se manda, para no gastar un intento.
    if (!isCode(code)) return setOther(true);
    setOther(false);
    setCamera(false);
    if (!busy) onRead(code);
  }
  const latest = useRef({ value, onChange, read });
  useEffect(() => { latest.current = { value, onChange, read }; });

  useEffect(() => {
    /** Lo que va llegando, y el otro campo donde cayó, para dejarlo como estaba. */
    let burst: { text: string; field: HTMLInputElement | null; before: string } | null = null;
    let timer = 0;
    const finish = () => {
      window.clearTimeout(timer);
      const done = burst;
      burst = null;
      if (!done) return;
      const own = inputRef.current;
      if (done.text.length >= 6) {
        if (done.field) {
          Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")!.set!.call(done.field, done.before);
          done.field.dispatchEvent(new Event("input", { bubbles: true }));
        }
        // Espera a que se guarde lo devuelto a ese campo.
        window.setTimeout(() => latest.current.read(done.text), 0);
      } else if (!done.field && own) {
        if (document.activeElement !== own) return latest.current.onChange((latest.current.value + done.text).slice(0, 10));
        own.setRangeText(done.text, own.selectionStart ?? own.value.length, own.selectionEnd ?? own.value.length, "end");
        own.dispatchEvent(new Event("input", { bubbles: true }));
      }
    };
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.ctrlKey || event.altKey || event.metaKey || event.repeat) return;
      if (burst && (event.key === "Enter" || event.key === "Tab")) {
        const scanned = burst.text.length >= 6;
        finish();
        if (scanned) {
          event.preventDefault();
          event.stopPropagation();
        }
        return;
      }
      if (!/^\d$/.test(event.key)) return finish();
      const target = event.target;
      const field = target instanceof HTMLInputElement && target !== inputRef.current ? target : null;
      burst ??= { text: "", field, before: field?.value ?? "" };
      burst.text += event.key;
      if (!field) event.preventDefault();
      window.clearTimeout(timer);
      timer = window.setTimeout(finish, scannerGap);
    };
    window.addEventListener("keydown", onKeyDown, true);
    return () => {
      window.clearTimeout(timer);
      window.removeEventListener("keydown", onKeyDown, true);
    };
  }, []);

  return (
    <>
      <label className="staff-field">Código máster: pásalo por el lector o escríbelo
        <input ref={inputRef} autoFocus={autoFocus} type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={value} onChange={(event) => { setOther(false); onChange(event.target.value.replace(/\D/g, "").slice(0, 10)); }} onKeyDown={(event) => {
          if (event.key !== "Enter") return;
          event.preventDefault();
          const written = event.currentTarget.value;
          if (written && !busy) onRead(written);
        }} />
      </label>
      {other && !camera && <p className="staff-error" role="alert">Ese no es el código máster.</p>}
      {camera
        ? <BarcodeCamera hint="Apunta a las barras del código máster" result={other ? { good: false, text: "Ese no es el código máster" } : null} onCode={read} onClose={() => setCamera(false)} />
        : <button className="staff-button is-light master-camera" type="button" disabled={busy} onClick={() => { setOther(false); setCamera(true); }}>Leer con la cámara</button>}
    </>
  );
}
