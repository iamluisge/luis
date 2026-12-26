"use client";

import { useRef, useState, type PointerEvent } from "react";

/** Recuadro para firmar con el dedo. Da la firma como foto, o null al borrarla. */
export default function SignaturePad({ label = "Firma del cliente", onChange }: { label?: string; onChange: (signature: File | null) => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const drawing = useRef(false);
  const drawn = useRef(0);
  const [signed, setSigned] = useState(false);

  function point(event: PointerEvent<HTMLCanvasElement>) {
    const { left, top, width, height } = event.currentTarget.getBoundingClientRect();
    return [(event.clientX - left) * event.currentTarget.width / width, (event.clientY - top) * event.currentTarget.height / height] as const;
  }

  function begin(event: PointerEvent<HTMLCanvasElement>) {
    const context = event.currentTarget.getContext("2d");
    if (!context) return;
    event.currentTarget.setPointerCapture(event.pointerId);
    drawing.current = true;
    context.lineWidth = 5;
    context.lineCap = "round";
    context.lineJoin = "round";
    context.strokeStyle = "#111";
    context.beginPath();
    context.moveTo(...point(event));
  }

  function move(event: PointerEvent<HTMLCanvasElement>) {
    const context = event.currentTarget.getContext("2d");
    if (!drawing.current || !context) return;
    context.lineTo(...point(event));
    context.stroke();
    drawn.current += 1;
  }

  function end() {
    if (!drawing.current) return;
    drawing.current = false;
    // Un toque suelto no es una firma.
    if (drawn.current < 8) return;
    setSigned(true);
    canvas.current?.toBlob((blob) => { if (blob && drawn.current) onChange(new File([blob], "firma.png", { type: "image/png" })); }, "image/png");
  }

  function clear() {
    canvas.current?.getContext("2d")?.clearRect(0, 0, canvas.current.width, canvas.current.height);
    drawn.current = 0;
    setSigned(false);
    onChange(null);
  }

  return (
    <div className="signature-pad">
      <strong>{label}</strong>
      <canvas ref={canvas} width={800} height={360} aria-label={`${label}: firma aquí con el dedo`} onPointerDown={begin} onPointerMove={move} onPointerUp={end} onPointerCancel={end} />
      <button className="staff-button is-light" type="button" disabled={!signed} onClick={clear}>Borrar firma</button>
    </div>
  );
}
