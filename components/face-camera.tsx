"use client";

import { useEffect, useRef, useState } from "react";
import { prepareFaceReader } from "@/lib/face-reader";
import type { Translate } from "@/lib/i18n";

export type FaceCapture = { descriptor: number[]; photo: string };

const timeLimit = 60_000;
/** Lo que puede perderse el rostro sin empezar de nuevo: en un teléfono lento pasa al parpadear. */
const blinkOfAnEye = 400;

type Step = "front" | "blink" | "smile" | "check";
const messages: Record<Step, string> = { front: "Mira de frente a la cámara", blink: "Cierra los ojos un segundo y ábrelos", smile: "¡Bien! Ahora sonríe", check: "¡Listo! Quédate un segundo…" };

const cameraErrors: Record<string, string> = {
  NotAllowedError: "El navegador no deja usar la cámara. Pulsa el candado junto a la dirección de la página, permite la cámara e inténtalo otra vez.",
  NotFoundError: "Esta computadora no tiene cámara. Conecta una e inténtalo otra vez.",
  NotReadableError: "Otro programa está usando la cámara. Ciérralo e inténtalo otra vez.",
};

/** Lo que se va comprobando, para verlo llenarse. */
const stages: { step: Step; label: string }[] = [{ step: "front", label: "Rostro" }, { step: "blink", label: "Ojos" }, { step: "smile", label: "Sonrisa" }];
const passed: Record<Step, number> = { front: 0, blink: 1, smile: 2, check: 3 };

/** Los puntos del rostro sobre la imagen, siguiéndolo. El video se ve en un cuadro: se dibuja en el mismo recorte. */
function drawFace(canvas: HTMLCanvasElement | null, video: HTMLVideoElement, face: { x: number; y: number }[] | null, done: boolean) {
  const pen = canvas?.getContext("2d");
  if (!canvas || !pen) return;
  if (canvas.width !== 480) canvas.width = canvas.height = 480;
  pen.clearRect(0, 0, 480, 480);
  if (!face) return;
  const { videoWidth: width, videoHeight: height } = video;
  const scale = 480 / Math.min(width, height);
  const at = (point: { x: number; y: number }) => [(point.x * width - width / 2) * scale + 240, (point.y * height - height / 2) * scale + 240] as const;
  pen.fillStyle = done ? "#5dffa5" : "#ffffff";
  pen.shadowColor = done ? "#22e07a" : "#ff2d4f";
  pen.shadowBlur = 7;
  // Uno de cada tres alcanza para dibujar el rostro sin taparlo.
  for (let index = 0; index < face.length; index += 3) {
    const [x, y] = at(face[index]);
    pen.fillRect(x - 1.2, y - 1.2, 2.4, 2.4);
  }
}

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
 * Lee el rostro de quien está frente a la cámara. Para la asistencia pide parpadear y sonreír,
 * para que no sirva poner una foto; con "justLook", al iniciar sesión, solo lo lee. Todo se calcula en el dispositivo.
 */
const asIs: Translate = (text) => text;

export default function FaceCamera({ onCapture, onProblem, justLook = false, t = asIs }: { t?: Translate; justLook?: boolean; onCapture: (capture: FaceCapture) => void; /** Quien la usa muestra el error a su manera. */ onProblem?: (text: string) => void }) {
  const videoRef = useRef<HTMLVideoElement>(null);
  const [message, setMessage] = useState("Preparando la cámara…");
  const meshRef = useRef<HTMLCanvasElement>(null);
  const [stage, setStage] = useState<Step>("front");
  const [seen, setSeen] = useState(false);
  const [problem, setProblem] = useState("");
  const [attempt, setAttempt] = useState(0);
  const finish = useRef(onCapture);
  finish.current = onCapture;
  const failed = useRef(onProblem);
  failed.current = onProblem;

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
      let serious = 1;
      let lastSeen = 0;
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
        const good = faces.length === 1 && Math.max(...xs) - Math.min(...xs) >= 0.15;
        if (good) lastSeen = Date.now();
        else if (!faces.length && Date.now() - lastSeen < blinkOfAnEye) continue;
        drawFace(meshRef.current, video, faces.length === 1 ? faces[0] : null, step === "check");
        setSeen(good);
        setStage(good ? step : "front");
        if (!good) {
          // Si la cara se va, hay que empezar otra vez: puede haber llegado otra persona.
          step = "front";
          front.length = 0;
          after.length = 0;
          smiling = 0;
          closed = false;
          open = 1;
          serious = 1;
          continue;
        }
        const measure = (name: string) => shapes[0].categories.find((shape) => shape.categoryName === name)?.score ?? 0;
        const eyes = Math.min(measure("eyeBlinkLeft"), measure("eyeBlinkRight"));
        const smile = (measure("mouthSmileLeft") + measure("mouthSmileRight")) / 2;

        if (step === "blink") {
          if (eyes > open + 0.22) closed = true;
          else if (closed && eyes < open + 0.12) step = "smile";
        } else if (step === "smile") {
          smiling = smile > Math.min(0.5, Math.max(0.3, serious + 0.2)) ? smiling + 1 : 0;
          if (smiling >= 3) step = "check";
        } else if (step === "check" || eyes < 0.5) {
          if (step === "front") {
            open = Math.min(open, eyes);
            serious = Math.min(serious, smile);
          }
          const descriptor = await reader.describe(video, faces[0], video.videoWidth, video.videoHeight);
          if (!active) return;
          (step === "front" ? front : after).push(descriptor);
          if (step === "front" && front.length === 3) {
            const ys = faces[0].map((point) => point.y);
            photo = snapshot(video, { x: Math.min(...xs) * video.videoWidth, y: Math.min(...ys) * video.videoHeight, width: (Math.max(...xs) - Math.min(...xs)) * video.videoWidth, height: (Math.max(...ys) - Math.min(...ys)) * video.videoHeight });
            if (justLook) {
              setStage("check");
              setMessage(messages.check);
              finish.current({ descriptor: average(front), photo });
              return;
            }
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
      if (active) throw new Error(`${step === "blink" ? "No vimos que cerraras los ojos." : step === "smile" ? "No vimos que sonrieras." : "No se pudo leer el rostro."} Busca buena luz, quítate la gorra o los lentes e inténtalo otra vez.`);
    }

    setProblem("");
    setMessage("Preparando la cámara…");
    setStage("front");
    setSeen(false);
    read().catch((error) => {
      if (!active) return;
      console.warn("No se pudo leer el rostro.", error);
      const text = cameraErrors[error?.name] ?? (error?.constructor === Error ? error.message : "No se pudo abrir la cámara. Inténtalo otra vez.");
      if (failed.current) failed.current(text);
      else setProblem(text);
    }).finally(() => stream?.getTracks().forEach((track) => track.stop()));
    return () => {
      active = false;
      stream?.getTracks().forEach((track) => track.stop());
    };
  }, [attempt, justLook]);

  if (problem) return <div className="face-camera"><p className="staff-error" role="alert">{t(problem)}</p><button className="staff-button" type="button" onClick={() => setAttempt(attempt + 1)}>{t("Intentar otra vez")}</button></div>;
  return (
    <div className="face-camera">
      <div className={`face-scan${seen ? " is-seen" : ""}${stage === "check" ? " is-done" : ""}`}>
        <video ref={videoRef} muted playsInline aria-label="Lo que ve la cámara" />
        <canvas ref={meshRef} aria-hidden="true" />
        <i className="face-scan-line" aria-hidden="true" />
        <i className="face-scan-corners" aria-hidden="true" />
      </div>
      {!justLook && <ol className="face-stages" aria-hidden="true">{stages.map(({ step, label }) => <li key={step} className={passed[stage] > passed[step] ? "is-done" : stage === step && seen ? "is-now" : undefined}>{t(label)}</li>)}</ol>}
      <p role="status">{t(message)}</p>
    </div>
  );
}
