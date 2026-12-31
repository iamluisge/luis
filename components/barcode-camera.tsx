"use client";

import { useEffect, useRef, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { prepareBarcodeReader } from "@/lib/barcode-reader";

const cameraErrors: Record<string, string> = {
  NotAllowedError: "El navegador no deja usar la cámara. Permítela en los ajustes de la página e inténtalo otra vez.",
  NotFoundError: "Este equipo no tiene cámara. Usa el lector.",
  NotReadableError: "Otro programa está usando la cámara. Ciérralo e inténtalo otra vez.",
};
/** El mismo código no se vuelve a leer hasta que deja de verse por este tiempo. */
const forget = 1500;

/** La cámara del teléfono como lector: se queda abierta y avisa de cada código que ve. */
export default function BarcodeCamera({ onCode, result, onClose, hint = "Apunta al código de la hoja de embalaje" }: { hint?: string; onCode: (code: string) => void; result: { good: boolean; text: string } | null; onClose: () => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Preparando la cámara…");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const found = useRef(onCode);
  found.current = onCode;

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;

    async function read() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no puede usar la cámara. Usa el lector.");
      const preparing = prepareBarcodeReader();
      preparing.catch(() => {});
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: "environment" }, width: { ideal: 1280 }, height: { ideal: 720 } } });
      stream = opened;
      const video = videoRef.current;
      if (!active || !video) return opened.getTracks().forEach((track) => track.stop());
      video.srcObject = opened;
      await video.play();
      const decode = await preparing;
      if (!active) return;
      setMessage("");
      const canvas = document.createElement("canvas");
      const context = canvas.getContext("2d", { willReadFrequently: true })!;
      const seen = new Map<string, number>();
      while (active) {
        if (video.videoWidth > 0) {
          canvas.width = video.videoWidth;
          canvas.height = video.videoHeight;
          context.drawImage(video, 0, 0);
          const codes = await decode(context.getImageData(0, 0, canvas.width, canvas.height));
          if (!active) return;
          for (const code of codes) {
            if (performance.now() - (seen.get(code) ?? -Infinity) > forget) found.current(code);
            seen.set(code, performance.now());
          }
        }
        await new Promise((resolve) => setTimeout(resolve, 80));
      }
    }

    setProblem("");
    setMessage("Preparando la cámara…");
    read().catch((error: unknown) => {
      stream?.getTracks().forEach((track) => track.stop());
      if (!active) return;
      reportBackground("No se pudo leer con la cámara.", error);
      const name = error instanceof DOMException ? error.name : "";
      setProblem(cameraErrors[name] ?? (error instanceof Error && error.message.includes("lector") ? error.message : "No se pudo abrir la cámara. Inténtalo otra vez o usa el lector."));
    });
    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt]);

  return (
    <div className="barcode-camera">
      {problem ? <p className="staff-error" role="alert">{problem}</p> : (
        <div className={`barcode-camera-view${result ? result.good ? " is-good" : " is-bad" : ""}`}>
          <video ref={videoRef} muted playsInline />
          <span className="barcode-camera-line" aria-hidden="true" />
          <p role={result && !result.good ? "alert" : "status"}>{message || (result ? `${result.good ? "✓" : "✕"} ${result.text}` : hint)}</p>
        </div>
      )}
      <div className="staff-form-buttons">
        {problem && <button className="staff-button" type="button" onClick={() => setAttempt((current) => current + 1)}>Intentar otra vez</button>}
        <button className="staff-button is-light" type="button" onClick={onClose}>Cerrar la cámara</button>
      </div>
    </div>
  );
}
