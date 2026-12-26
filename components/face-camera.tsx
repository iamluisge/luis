"use client";

import { useEffect, useRef, useState } from "react";
import { prepareFaceReader } from "@/lib/face-reader";

export type FaceCapture = { descriptor: number[]; photo: string };

const timeLimit = 60_000;

type Step = "front" | "blink" | "smile" | "check";
const messages: Record<Step, string> = { front: "Mira de frente a la cámara", blink: "Parpadea una vez", smile: "¡Bien! Ahora sonríe", check: "¡Listo! Quédate un segundo…" };

const cameraErrors: Record<string, string> = {
  NotAllowedError: "El navegador no deja usar la cámara. Pulsa el candado junto a la dirección de la página, permite la cámara e inténtalo otra vez.",
  NotFoundError: "Esta computadora no tiene cámara. Conecta una e inténtalo otra vez.",
  NotReadableError: "Otro programa está usando la cámara. Ciérralo e inténtalo otra vez.",
};

const average = (rows: number[][]) => rows[0].map((_, index) => rows.reduce((sum, row) => sum + row[index], 0) / rows.length);

/** El rostro recortado, pequeño. */
function snapshot(video: HTMLVideoElement, box: { x: number; y: number; width: number; height: number }) {
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = 240;
  const size = Math.min(video.videoWidth, video.videoHeight, Math.max(box.width, box.height) * 1.7);
  const left = Math.min(Math.max(0, box.x + box.width / 2 - size / 2), video.videoWidth - size);
  const top = Math.min(Math.max(0, box.y + box.height / 2 - size / 2), video.videoHeight - size);
  canvas.getContext("2d")!.drawImage(video, left, top, size, size, 0, 0, 240, 240);
  return canvas.toDataURL("image/jpeg", 0.75);
}

/**
 * Lee el rostro de quien está frente a la cámara. Antes de aceptarlo pide parpadear y sonreír,
 * para que no sirva poner una foto. Todo se calcula en el dispositivo.
 */
export default function FaceCamera({ onCapture }: { onCapture: (capture: FaceCapture) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Preparando la cámara…");
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const finish = useRef(onCapture);
  finish.current = onCapture;

  useEffect(() => {
    let active = true;
    let stream: MediaStream | null = null;
    const pause = (time: number) => new Promise((resolve) => setTimeout(resolve, time));

    async function read() {
      if (!navigator.mediaDevices?.getUserMedia) throw new Error("Este navegador no puede usar la cámara.");
      // La cámara se ve de una vez, aunque el lector todavía se esté preparando.
      const preparing = prepareFaceReader();
      preparing.catch(() => {});
      const opened = await navigator.mediaDevices.getUserMedia({ video: { facingMode: "user", width: { ideal: 640 }, height: { ideal: 480 } } });
      stream = opened;
      const video = videoRef.current;
      if (!active || !video) return opened.getTracks().forEach((track) => track.stop());
      video.srcObject = opened;
      await video.play();
      setMessage("Preparando el lector…");
      const reader = await preparing;
      if (!active) return;

      const front: number[][] = [];
      const after: number[][] = [];
      let step: Step = "front";
      // Los ojos de cada quien, abiertos: el parpadeo se mide contra eso.
      let open = 1;
      let closed = false;
      let smiling = 0;
      let photo = "";
      const started = Date.now();
      while (active && Date.now() - started < timeLimit) {
        await pause(15);
        if (!active) return;
        const { faceLandmarks: faces, faceBlendshapes: shapes } = reader.look(video);
        const xs = faces[0]?.map((point) => point.x) ?? [];
        if (faces.length !== 1) setMessage(faces.length > 1 ? "Debe salir una sola persona" : "Acércate y mira a la cámara");
        else if (Math.max(...xs) - Math.min(...xs) < 0.15) setMessage("Acércate un poco más");
        else setMessage(messages[step]);
        if (faces.length !== 1 || Math.max(...xs) - Math.min(...xs) < 0.15) {
          // Si la cara se va, hay que empezar otra vez: puede haber llegado otra persona.
          step = "front";
          front.length = 0;
          after.length = 0;
          smiling = 0;
          closed = false;
          open = 1;
          continue;
        }
        const measure = (name: string) => shapes[0].categories.find((shape) => shape.categoryName === name)?.score ?? 0;
        const eyes = Math.min(measure("eyeBlinkLeft"), measure("eyeBlinkRight"));
        const smile = (measure("mouthSmileLeft") + measure("mouthSmileRight")) / 2;

        if (step === "blink") {
          if (eyes > open + 0.3) closed = true;
          else if (closed && eyes < open + 0.15) step = "smile";
        } else if (step === "smile") {
          smiling = smile > 0.5 ? smiling + 1 : 0;
          if (smiling >= 4) step = "check";
        } else if (step === "check" || eyes < 0.5) {
          if (step === "front") open = Math.min(open, eyes);
          const descriptor = await reader.describe(video, faces[0], video.videoWidth, video.videoHeight);
          if (!active) return;
          (step === "front" ? front : after).push(descriptor);
          if (step === "front" && front.length === 3) {
            const ys = faces[0].map((point) => point.y);
            photo = snapshot(video, { x: Math.min(...xs) * video.videoWidth, y: Math.min(...ys) * video.videoHeight, width: (Math.max(...xs) - Math.min(...xs)) * video.videoWidth, height: (Math.max(...ys) - Math.min(...ys)) * video.videoHeight });
            step = "blink";
          }
        }
        if (after.length >= 1) {
          const one = average(front);
          const other = average(after);
          if (Math.hypot(...one.map((value, index) => value - other[index])) > 0.55) throw new Error("Cambió la persona frente a la cámara. Inténtalo otra vez.");
          finish.current({ descriptor: one, photo });
          return;
        }
      }
      if (active) throw new Error(`${step === "blink" ? "No vimos que parpadearas." : step === "smile" ? "No vimos que sonrieras." : "No se pudo leer el rostro."} Busca buena luz, quítate la gorra o los lentes e inténtalo otra vez.`);
    }

    setProblem("");
    setMessage("Preparando la cámara…");
    read().catch((error) => {
      if (!active) return;
      console.warn("No se pudo leer el rostro.", error);
      setProblem(cameraErrors[error?.name] ?? (error?.constructor === Error ? error.message : "No se pudo abrir la cámara. Inténtalo otra vez."));
    }).finally(() => stream?.getTracks().forEach((track) => track.stop()));
    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt]);

  if (problem) return <div className="face-camera"><p className="staff-error" role="alert">{problem}</p><button className="staff-button" type="button" onClick={() => setAttempt(attempt + 1)}>Intentar otra vez</button></div>;
  return (
    <div className="face-camera">
      <video ref={videoRef} muted playsInline aria-label="Lo que ve la cámara" />
      <p role="status">{message}</p>
    </div>
  );
}
