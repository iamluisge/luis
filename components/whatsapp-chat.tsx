"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import Image from "next/image";
import WinkyChat, { type ChatArticle } from "@/components/winky-chat";
import type { Language, Translate } from "@/lib/i18n";

const phone = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");

function WhatsAppIcon() {
  return (
    <svg viewBox="0 0 24 24" aria-hidden="true">
      <path d="M17.47 14.38c-.3-.15-1.76-.87-2.03-.97-.27-.1-.47-.15-.67.15-.2.3-.77.97-.94 1.17-.17.2-.35.22-.64.07-.3-.15-1.26-.46-2.39-1.48-.88-.79-1.48-1.76-1.65-2.06-.17-.3-.02-.46.13-.6.13-.14.3-.35.45-.53.15-.17.2-.3.3-.5.1-.2.05-.37-.03-.52-.07-.15-.67-1.61-.91-2.2-.24-.58-.49-.5-.67-.51l-.57-.01c-.2 0-.52.07-.79.37-.27.3-1.04 1.02-1.04 2.48s1.07 2.88 1.21 3.07c.15.2 2.1 3.2 5.08 4.49.71.3 1.26.49 1.7.63.71.22 1.36.19 1.87.12.57-.09 1.76-.72 2-1.42.25-.69.25-1.29.18-1.41-.07-.13-.27-.2-.57-.35m-5.42 7.4h-.01a9.87 9.87 0 0 1-5.03-1.38l-.36-.21-3.74.98 1-3.65-.24-.37a9.86 9.86 0 0 1-1.51-5.26c0-5.45 4.44-9.88 9.89-9.88 2.64 0 5.12 1.03 6.99 2.9a9.82 9.82 0 0 1 2.89 6.99c0 5.45-4.44 9.88-9.88 9.88m8.41-18.3A11.81 11.81 0 0 0 12.05 0C5.5 0 .16 5.34.16 11.89c0 2.1.55 4.14 1.59 5.95L.06 24l6.3-1.65a11.88 11.88 0 0 0 5.68 1.45h.01c6.55 0 11.89-5.34 11.89-11.89a11.82 11.82 0 0 0-3.48-8.42" />
    </svg>
  );
}

type Props = {
  product: { id: string; name: string } | null;
  articles: ChatArticle[];
  onSee: (id: string) => void;
  onPhoto: () => void;
  onAccount: () => void;
  language: Language;
  t: Translate;
};

/** Las dos ayudas de la tienda: Winky contesta al momento y WhatsApp lleva con una persona. */
export function WhatsAppChat({ product, articles, onSee, onPhoto, onAccount, language, t }: Props) {
  const [open, setOpen] = useState(false);
  const [winkyOpen, setWinkyOpen] = useState(false);
  const winkyRef = useRef<HTMLButtonElement>(null);
  const [message, setMessage] = useState("");
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open && !winkyOpen) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      setWinkyOpen(false);
      (open ? buttonRef : winkyRef).current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open, winkyOpen]);

  // Al abrir otra cosa, el chat se quita del medio.
  const leaving = (go: () => void) => () => { setWinkyOpen(false); go(); };

  function send(event: FormEvent) {
    event.preventDefault();
    const text = [
      message.trim(),
      product && `${product.name}\n${window.location.origin}/?producto=${product.id}`,
    ].filter(Boolean).join("\n\n");
    window.open(`https://wa.me/${phone}?text=${encodeURIComponent(text)}`, "_blank", "noopener,noreferrer");
    setMessage("");
    setOpen(false);
  }

  return (
    <div className="whatsapp-chat">
      {winkyOpen && <WinkyChat articles={articles} phone={phone} onSee={(id) => leaving(() => onSee(id))()} onPhoto={leaving(onPhoto)} onAccount={leaving(onAccount)} onClose={() => { setWinkyOpen(false); winkyRef.current?.focus(); }} language={language} t={t} />}
      {open && (
        <form id="whatsapp-form" onSubmit={send}>
          <strong>{t("¿Tienes alguna duda?")}</strong>
          <label htmlFor="whatsapp-message">{t("Escribe tu mensaje y te respondemos por WhatsApp.")}</label>
          <textarea id="whatsapp-message" rows={4} maxLength={1000} required autoFocus value={message} onChange={(event) => setMessage(event.target.value)} />
          {product && <small>{t("Incluiremos el producto que estás viendo: {name}", { name: product.name })}</small>}
          <button type="submit" disabled={!message.trim()}>{t("Enviar por WhatsApp")}</button>
        </form>
      )}
      {!winkyOpen && !open && (
        <button ref={winkyRef} className="winky-button" type="button" aria-label={t("Pregúntale a Winky")} onClick={() => setWinkyOpen(true)}>
          <span>{t("Pregúntale a Winky")}</span>
          <i><Image src="/winky/carita.webp" alt="" width={480} height={483} /></i>
        </button>
      )}
      {phone && !winkyOpen && <button ref={buttonRef} className="whatsapp-button" type="button" aria-expanded={open} aria-controls="whatsapp-form" aria-label={t(open ? "Cerrar" : "Escríbenos por WhatsApp")} onClick={() => setOpen(!open)}>
        {open ? <span aria-hidden="true">×</span> : <WhatsAppIcon />}
      </button>}
    </div>
  );
}
