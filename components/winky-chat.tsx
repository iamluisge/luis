"use client";

import Image from "next/image";
import { useEffect, useRef, useState, type FormEvent } from "react";
import WinkyFigure from "@/components/winky-figure";
import WinkyName from "@/components/winky-name";
import { bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.53.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.91-2.2-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.42.25-.69.25-1.29.18-1.41-.07-.13-.27-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.81 11.81 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89a11.82 11.82 0 0 0-3.48-8.42" />
    </svg>
  );
}

type Reply = { answer: string; spoken: { text: string; seal: string }[]; action: "none" | "whatsapp" | "photo" | "account"; articles: string[] };
type Line = { from: "customer" | "winky"; text: string; action?: Reply["action"]; articles?: string[] };
export type ChatArticle = { id: string; name: string; photo?: string; price: string };

const wholesaleQuestion = "¿Cómo compro al por mayor?";
const questions = ["¿Cómo trabajan?", "¿Cuándo llega mi pedido?", wholesaleQuestion, "¿Cómo me sale más barato?", "¿Cómo puedo pagar?", "¿Cómo aparto mercancía?", "¿Cuánto cuesta el envío?"];

/** Winky en la página: contesta lo que preguntan siempre. La conversación se queda en este teléfono y se borra al cerrar la página. */
export default function WinkyChat({ product, articles, phone, signedIn, wholesale, onSee, onPhoto, onAccount, onClose, language, t }: {
  /** El que está mirando: va en el mensaje a la representante. */
  product: { id: string; name: string } | null;
  articles: ChatArticle[];
  phone?: string;
  signedIn: boolean;
  /** Ya compra al por mayor: no se le sugiere preguntar cómo se hace. */
  wholesale: boolean;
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
  const { muted, toggleMuted, talking, say, hush } = useWinkyVoice(true);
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
      // Con su sesión, Winky sabe quién le escribe.
      const session = (await getSupabaseBrowserClient()?.auth.getSession())?.data.session;
      const response = await fetch("/api/winky", {
        method: "POST",
        headers: { "Content-Type": "application/json", ...(session ? { Authorization: `Bearer ${session.access_token}` } : {}) },
        signal: AbortSignal.timeout(30_000),
        body: JSON.stringify({ language, turns: next.slice(-10).map(({ from, text: said }) => ({ from, text: said })) }),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const reply = await response.json() as Reply;
      setLines([...next, { from: "winky", text: reply.answer, action: reply.action, articles: reply.articles }]);
      if (!muted && reply.spoken.length > 0) void say(reply.spoken.map(({ text: part, seal }) => {
        const voice = fetchVoice({ text: part, language, seal });
        // Si falla, se sabe cuando le toque hablar.
        voice.catch(() => {});
        return { source: voice };
      })).catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    } catch (error) {
      console.warn("Winky no contestó.", error);
      setLines([...next, { from: "winky", text: t("Ahora mismo no puedo contestarte. Escríbenos por WhatsApp y te ayudamos."), action: "whatsapp" }]);
    }
    setBusy(false);
  }

  const toWhatsApp = () => `https://wa.me/${phone}?text=${encodeURIComponent(["Representante", product && `${product.name}\n${window.location.origin}/?producto=${product.id}`].filter(Boolean).join("\n\n"))}`;
  const button = (action: Line["action"]) => {
    if (action === "whatsapp" && phone) return <a href={toWhatsApp()} target="_blank" rel="noreferrer">{t("Hablar por WhatsApp")}</a>;
    if (action === "photo") return <button type="button" onClick={onPhoto}>{t("Buscar con una foto")}</button>;
    if (action === "account") return <button type="button" onClick={onAccount}>{t("Mi cuenta")}</button>;
    return null;
  };

  return (
    <section className="winky-panel" role="dialog" aria-labelledby="winky-title">
      <header>
        <WinkyFigure className="winky-hero" talking={talking} />
        <div><h2 id="winky-title"><WinkyName /></h2><p>{t("Tu asistente virtual")}</p></div>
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
        {lines.length === 0 && <div className="winky-questions">{[...(signedIn ? ["¿Cuál es mi código?"] : []), ...questions.filter((question) => !wholesale || question !== wholesaleQuestion)].map((question) => <button key={question} type="button" onClick={() => void ask(t(question))}>{t(question)}</button>)}</div>}
        <div ref={endRef} />
      </div>
      {phone && <a className="winky-whatsapp" href={toWhatsApp()} target="_blank" rel="noreferrer"><WhatsAppIcon /><span><strong>{t("Hablar con una representante")}</strong>{t("Por WhatsApp")}</span></a>}
      <form onSubmit={(event: FormEvent) => { event.preventDefault(); void ask(draft); }}>
        <input ref={inputRef} aria-label={t("Escribe tu pregunta")} placeholder={t("Escribe tu pregunta")} maxLength={500} value={draft} onChange={(event) => setDraft(event.target.value)} />
        <button type="submit" aria-label={t("Enviar")} disabled={busy || !draft.trim()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg></button>
      </form>
    </section>
  );
}
