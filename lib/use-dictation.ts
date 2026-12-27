import { useCallback, useEffect, useRef, useState } from "react";

type SpeechResults = ArrayLike<ArrayLike<{ transcript: string }>>;
type Recognition = {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((event: { results: SpeechResults }) => void) | null;
  onerror: ((event: { error: string }) => void) | null;
  onend: (() => void) | null;
  start: () => void;
  stop: () => void;
  abort: () => void;
};
type SpeechWindow = Window & { SpeechRecognition?: new () => Recognition; webkitSpeechRecognition?: new () => Recognition };

const problems: Record<string, string> = {
  "not-allowed": "El navegador no tiene permiso para usar el micrófono. Permítelo o escribe la explicación.",
  "service-not-allowed": "Este navegador no deja dictar. Escribe la explicación.",
  "audio-capture": "No se encontró ningún micrófono. Conéctalo o escribe la explicación.",
  "no-speech": "No se escuchó nada. Pulsa «Hablar» e inténtalo otra vez.",
  network: "No hay conexión para dictar. Inténtalo otra vez o escribe la explicación.",
};

/** Convierte lo que se habla en texto, con el dictado del propio navegador. */
export function useDictation(onText: (text: string) => void) {
  const [supported, setSupported] = useState(false);
  const [listening, setListening] = useState(false);
  const [problem, setProblem] = useState("");
  const recognition = useRef<Recognition | null>(null);
  const report = useRef(onText);
  useEffect(() => { report.current = onText; });

  useEffect(() => {
    const view = window as SpeechWindow;
    setSupported(window.isSecureContext && Boolean(view.SpeechRecognition ?? view.webkitSpeechRecognition));
    return () => {
      const active = recognition.current;
      recognition.current = null;
      active?.abort();
    };
  }, []);

  const stop = useCallback(() => recognition.current?.stop(), []);
  /** before: lo que ya estaba escrito; lo hablado se añade detrás. */
  const start = useCallback((before: string) => {
    const view = window as SpeechWindow;
    const Speech = view.SpeechRecognition ?? view.webkitSpeechRecognition;
    if (!Speech || recognition.current) return;
    const active = new Speech();
    active.lang = "es-DO";
    active.continuous = true;
    active.interimResults = true;
    active.onresult = ({ results }) => {
      if (recognition.current !== active) return;
      const spoken = Array.from(results, (result) => result[0].transcript.trim()).filter(Boolean).join(" ");
      report.current([before.trim(), spoken].filter(Boolean).join(" "));
    };
    active.onerror = ({ error }) => {
      if (error !== "aborted") setProblem(problems[error] ?? "No se pudo dictar. Escribe la explicación.");
    };
    active.onend = () => {
      if (recognition.current !== active) return;
      recognition.current = null;
      setListening(false);
    };
    setProblem("");
    try {
      active.start();
      recognition.current = active;
      setListening(true);
    } catch {
      setProblem("No se pudo dictar. Escribe la explicación.");
    }
  }, []);

  return { supported, listening, problem, start, stop };
}
