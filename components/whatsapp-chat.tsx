"use client";

import { useEffect, useRef, useState } from "react";
import WinkyChat, { type ChatArticle } from "@/components/winky-chat";
import WinkyFigure from "@/components/winky-figure";
import type { Language, Translate } from "@/lib/i18n";

const phone = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");

type Props = {
  product: { id: string; name: string } | null;
  articles: ChatArticle[];
  signedIn: boolean;
  wholesale: boolean;
  onSee: (id: string) => void;
  onPhoto: () => void;
  onAccount: () => void;
  language: Language;
  t: Translate;
};

/** La ayuda de la tienda: Winky contesta al momento y, desde su ventana, se pasa a WhatsApp con una persona. */
export function WhatsAppChat({ product, articles, signedIn, wholesale, onSee, onPhoto, onAccount, language, t }: Props) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    if (!open) return;
    function onKeyDown(event: KeyboardEvent) {
      if (event.key !== "Escape") return;
      setOpen(false);
      buttonRef.current?.focus();
    }
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [open]);

  // Al abrir otra cosa, el chat se quita del medio.
  const leaving = (go: () => void) => () => { setOpen(false); go(); };

  return (
    <div className="whatsapp-chat">
      {open
        ? <WinkyChat product={product} articles={articles} phone={phone} signedIn={signedIn} wholesale={wholesale} onSee={(id) => leaving(() => onSee(id))()} onPhoto={leaving(onPhoto)} onAccount={leaving(onAccount)} onClose={() => { setOpen(false); buttonRef.current?.focus(); }} language={language} t={t} />
        : (
          <button ref={buttonRef} className="winky-button" type="button" aria-label={t("Pregúntale a Winky")} onClick={() => setOpen(true)}>
            <span>{t("Pregúntale a Winky")}</span>
            <WinkyFigure className="is-waving" talking={false} quiet />
          </button>
        )}
    </div>
  );
}
