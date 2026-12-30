"use client";

import { useEffect, useRef, useState } from "react";

export type Question = {
  title: string; text?: string; /** Lo que dice el botón que acepta. */ confirm: string;
  /** "undo": quitar o deshacer; "send": sale un mensaje. */ kind?: "undo" | "send" | "ask";
  /** El monto, en grande. */ amount?: string;
  rows?: { label: string; value: string }[];
  /** Avisos cortos, uno por línea. */ notes?: string[];
};
type Asked = Question & { answer: (accepted: boolean) => void };

let show: ((question: Asked) => void) | undefined;
/** Pregunta antes de hacer algo, con la ventana de Winkel en lugar de la del navegador. */
export const askConfirm = (question: Question) => new Promise<boolean>((answer) => show ? show({ ...question, answer }) : answer(false));

const icons = {
  undo: "M4 9h10a5 5 0 0 1 0 10h-3M4 9l4-4M4 9l4 4",
  send: "M21 3 10 14M21 3l-7 18-4-7-7-4z", ask: "M12 3l10 18H2zM12 10v5M12 18v.1",
};

/** Va una sola vez, en el marco del panel. */
export default function ConfirmDialog() {
  const [question, setQuestion] = useState<Asked | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const waiting = useRef<Asked | null>(null);

  useEffect(() => {
    show = (next) => {
      waiting.current?.answer(false);
      waiting.current = next;
      setQuestion(next);
    };
    return () => { show = undefined; waiting.current?.answer(false); waiting.current = null; };
  }, []);
  useEffect(() => { if (question && !dialog.current?.open) dialog.current?.showModal(); }, [question]);

  function close(accepted: boolean) {
    waiting.current?.answer(accepted);
    waiting.current = null;
    setQuestion(null);
  }

  if (!question) return null;
  const { title, text, confirm, kind = "ask", amount, rows = [], notes = [] } = question;
  return (
    <dialog ref={dialog} className="ask-dialog" data-kind={kind} aria-labelledby="ask-title" onCancel={(event) => { event.preventDefault(); close(false); }} onClick={(event) => { if (event.target === event.currentTarget) close(false); }}>
      <div>
        <span className="ask-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d={icons[kind]} /></svg></span>
        <h2 id="ask-title">{title}</h2>
        {amount && <strong className="ask-amount">{amount}</strong>}
        {text && <p>{text}</p>}
        {rows.length > 0 && <dl>{rows.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>}
        {notes.length > 0 && <ul>{notes.map((note) => <li key={note}>{note}</li>)}</ul>}
        <footer><button type="button" onClick={() => close(false)}>Cancelar</button><button type="button" className="is-main" autoFocus onClick={() => close(true)}>{confirm}</button></footer>
      </div>
    </dialog>
  );
}
