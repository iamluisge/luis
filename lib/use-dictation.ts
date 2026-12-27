import { useCallback, useEffect, useRef, useState } from "react";
import { fetchRetry } from "@/lib/fetch-retry";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Hasta dos minutos: sobra para explicar un producto. */
const longest = 120_000;

function microphoneProblem(error: unknown) {
  const name = error instanceof DOMException ? error.name : "";
  if (name === "NotAllowedError") return "El navegador no tiene permiso para usar el micrófono. Permítelo en el candado, junto a la dirección, o escribe la explicación.";
  if (name === "NotFoundError") return "No se encontró ningún micrófono. Conéctalo o escribe la explicación.";
  if (name === "NotReadableError") return "Otro programa está usando el micrófono. Ciérralo e inténtalo otra vez.";
  return "No se pudo abrir el micrófono. Escribe la explicación.";
}

/** Graba lo que se habla y la inteligencia artificial lo pasa a texto. No depende del dictado del navegador, que muchos no traen. */
export function useDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [state, setState] = useState<"idle" | "listening" | "writing">("idle");
  const [problem, setProblem] = useState("");
  const recorder = useRef<MediaRecorder | null>(null);
  const busy = useRef(false);
  const left = useRef<AbortController | null>(null);
  const report = useRef(onText);
  useEffect(() => { report.current = onText; });

  useEffect(() => {
    const controller = new AbortController();
    left.current = controller;
    setSupported(window.isSecureContext && Boolean(navigator.mediaDevices?.getUserMedia) && typeof MediaRecorder === "function");
    return () => {
      controller.abort();
      if (recorder.current?.state === "recording") recorder.current.stop();
    };
  }, []);

  const stop = useCallback(() => { if (recorder.current?.state === "recording") recorder.current.stop(); }, []);

  /** before: lo que ya estaba escrito; lo hablado se añade detrás. */
  const start = useCallback(async (before: string) => {
    const signal = left.current?.signal;
    if (busy.current || !signal) return;
    busy.current = true;
    setProblem("");
    let stream: MediaStream;
    try {
      stream = await navigator.mediaDevices.getUserMedia({ audio: true });
    } catch (error) {
      console.warn("No se pudo abrir el micrófono.", error);
      busy.current = false;
      if (!signal.aborted) setProblem(microphoneProblem(error));
      return;
    }
    const release = () => stream.getTracks().forEach((track) => track.stop());
    if (signal.aborted) return release();

    try {
      const chunks: Blob[] = [];
      const active = new MediaRecorder(stream, { audioBitsPerSecond: 48_000 });
      const limit = window.setTimeout(() => { if (active.state === "recording") active.stop(); }, longest);
      active.ondataavailable = ({ data }) => { if (data.size > 0) chunks.push(data); };
      active.onstop = async () => {
        window.clearTimeout(limit);
        release();
        recorder.current = null;
        if (signal.aborted) return;
        setState("writing");
        try {
          const body = new FormData();
          body.append("audio", new Blob(chunks, { type: active.mimeType }), "voz");
          const { data } = await getSupabaseBrowserClient()!.auth.getSession();
          const response = await fetchRetry("/api/dictation", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body, signal });
          const result = await response?.json().catch(() => null) as { text?: string; error?: string } | null;
          if (!response?.ok || !result?.text) throw new Error(result?.error ?? "No se pudo pasar tu voz a texto. Inténtalo otra vez.");
          report.current([before.trim(), result.text].filter(Boolean).join(" "));
        } catch (error) {
          if (signal.aborted) return;
          console.warn("No se pudo dictar.", error);
          setProblem(error instanceof Error && !(error instanceof TypeError) ? error.message : "No se pudo pasar tu voz a texto. Inténtalo otra vez.");
        }
        busy.current = false;
        setState("idle");
      };
      active.start();
      recorder.current = active;
      setState("listening");
    } catch (error) {
      console.warn("No se pudo grabar.", error);
      release();
      busy.current = false;
      setProblem(microphoneProblem(error));
    }
  }, []);

  return { supported, listening: state === "listening", writing: state === "writing", problem, start, stop };
}
