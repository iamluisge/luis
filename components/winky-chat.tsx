"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import WinkyFigure from "@/components/winky-figure";
import { bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";

type Reply = { answer: string; spoken: string; seal: string; action: "none" | "whatsapp" | "photo" | "account"; articles: string[] };
type Line = { from: "customer" | "winky"; text: string; action?: Reply["action"]; articles?: string[] };
export type ChatArticle = { id: string; name: string; photo?: string; price: string };

const questions = ["¿Cómo trabajan?", "¿Cuándo llega mi pedido?", "¿Cómo compro al por mayor?", "¿Cómo me sale más barato?", "¿Cómo puedo pagar?", "¿Cómo aparto mercancía?", "¿Cuánto cuesta el envío?", "Hablar con una representante"];

/** Winky en la página: contesta lo que preguntan siempre. La conversación se queda en este teléfono y se borra al cerrar la página. */
export default function WinkyChat({ articles, phone, onSee, onPhoto, onAccount, onClose, language, t }: {
  articles: ChatArticle[];
  phone?: string;
  onSee: (id: string) => void;
  onPhoto: () => void;
  onAccount: () => void;
  onClose: () => void;
  language: Language;
  t: Translate;
}) {
  const [lines, setLines] = useState<Line[]>([]);
  const [draft, setDraft] = useState("");
  const [busy, setBusy] = useState(false);
  const { muted, toggleMuted, talking, say, hush } = useWinkyVoice();
  const endRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Recién abierta no baja: se vería sin el saludo.
  useEffect(() => { if (lines.length > 0 || busy) endRef.current?.scrollIntoView({ block: "nearest" }); }, [lines, busy]);
  // En el teléfono no: taparía las preguntas con el teclado.
  useEffect(() => { if (window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus(); }, []);

  // Sale ladrando y saluda. Nunca sola: solo cuando el cliente la toca.
  useEffect(() => {
    const voice = fetchVoice({ hello: true, language });
    voice.catch(() => {});
    void say([bark, { source: voice }]).catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    return hush;
  }, [hush, language, say]);

  async function ask(text: string) {
    const question = text.trim();
    if (!question || busy) return;
    const next: Line[] = [...lines, { from: "customer", text: question }];
    setLines(next);
    setDraft("");
    setBusy(true);
    hush();
    try {
      const response = await fetch("/api/winky", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ language, turns: next.slice(-10).map(({ from, text: said }) => ({ from, text: said })) }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reply = await response.json() as Reply;
      setLines([...next, { from: "winky", text: reply.answer, action: reply.action, articles: reply.articles }]);
      if (!muted && reply.spoken) void say([{ source: fetchVoice({ text: reply.spoken, language, seal: reply.seal }) }]).catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    } catch (error) {
      console.warn("Winky no contestó.", error);
      setLines([...next, { from: "winky", text: t("Ahora mismo no puedo contestarte. Escríbenos por WhatsApp y te ayudamos."), action: "whatsapp" }]);
    }
    setBusy(false);
  }

  const button = (action: Line["action"]) => {
    if (action === "whatsapp" && phone) return <a href={`https://wa.me/${phone}?text=${encodeURIComponent("Representante")}`} target="_blank" rel="noreferrer">{t("Hablar por WhatsApp")}</a>;
    if (action === "photo") return <button type="button" onClick={onPhoto}>{t("Buscar con una foto")}</button>;
    if (action === "account") return <button type="button" onClick={onAccount}>{t("Mi cuenta")}</button>;
    return null;
  };

  return (
    <section className="winky-panel" role="dialog" aria-labelledby="winky-title">
      <header>
        <WinkyFigure className="winky-hero" talking={talking} />
        <div><h2 id="winky-title">Winky</h2><p>{t("Tu asistente virtual")}</p></div>
        <button type="button" aria-label={t(muted ? "Activar la voz de Winky" : "Silenciar a Winky")} aria-pressed={muted} title={t(muted ? "Activar la voz de Winky" : "Silenciar a Winky")} onClick={toggleMuted}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={muted ? "M4 9v6h4l5 4V5L8 9H4ZM17 9l5 6M22 9l-5 6" : "M4 9v6h4l5 4V5L8 9H4ZM16.500 8.500a5 5 0 0 1 0 7M19 6a8.500 8.500 0 0 1 0 12"} /></svg></button>
        <button type="button" aria-label={t("Cerrar")} onClick={onClose}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
      </header>
      <div className="winky-lines" aria-live="polite">
        <p className="is-winky">{t("¡Guau, guau! 🐾 ¡Hola! Soy Winky, tu asistente virtual. ¿En qué te puedo ayudar?")}</p>
        {lines.map((line, index) => (
          <div key={index} className={line.from === "winky" ? "is-winky" : "is-customer"}>
            <p>{line.text}</p>
            {line.articles?.map((id) => {
              const article = articles.find((item) => item.id === id);
              return article && <button className="winky-article" type="button" key={id} onClick={() => onSee(id)}>{article.photo && <Image src={article.photo} alt="" width={96} height={120} />}<span><strong>{t(article.name)}</strong>{article.price}</span></button>;
            })}
            {line.from === "winky" && index === lines.length - 1 && button(line.action)}
          </div>
        ))}
        {busy && <p className="is-winky winky-typing" role="status" aria-label={t("Winky está escribiendo")}><i /><i /><i /></p>}
        {lines.length === 0 && <div className="winky-questions">{questions.map((question) => <button key={question} type="button" onClick={() => void ask(t(question))}>{t(question)}</button>)}</div>}
        <div ref={endRef} />
      </div>
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(draft); }}>
        <input ref={inputRef} aria-label={t("Escribe tu pregunta")} placeholder={t("Escribe tu pregunta")} maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" aria-label={t("Enviar")} disabled={busy || !draft.trim()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
      </form>
    </section>
  );
}
