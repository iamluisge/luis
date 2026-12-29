"use client";

import { useEffect, useRef, useState } from "react";

const notices = "p.staff-card[role], .staff-error[role], .inventory-message[role], .expense-done, .voucher-good[role]";
/** Lo que ocupa la barra de arriba, que tapa el principio de la página. */
const barHeight = 72;

/** Los avisos salen al principio de la página. Si al tocar un botón su aviso queda fuera de la vista, se repite aquí, flotando. */
export default function NoticeToast() {
  const [toast, setToast] = useState<{ text: string; bad: boolean } | null>(null);
  const clicked = useRef(0);

  useEffect(() => {
    let timer = 0;
    const touch = () => { clicked.current = Date.now(); };
    const observer = new MutationObserver((changes) => {
      if (Date.now() - clicked.current > 30_000) return;
      for (const change of changes) {
        const parts = change.type === "characterData" ? [change.target] : [...change.addedNodes];
        for (const part of parts) {
          const element = part instanceof Element ? part : part.parentElement;
          const notice = element?.closest(notices) ?? element?.querySelector(notices);
          const text = notice?.textContent?.trim();
          if (!notice || !text || !notice.closest(".staff-content")) continue;
          const { top, bottom } = notice.getBoundingClientRect();
          if (top >= barHeight && bottom <= window.innerHeight) continue;
          window.clearTimeout(timer);
          const bad = notice.getAttribute("role") === "alert";
          setToast({ text, bad });
          timer = window.setTimeout(() => setToast(null), bad ? 9_000 : 5_000);
          return;
        }
      }
    });
    document.addEventListener("click", touch, true);
    document.addEventListener("submit", touch, true);
    observer.observe(document.body, { childList: true, subtree: true, characterData: true });
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener("click", touch, true);
      document.removeEventListener("submit", touch, true);
      observer.disconnect();
    };
  }, []);

  if (!toast) return null;
  // El aviso original ya lo leen los lectores de pantalla.
  return <button className={`notice-toast${toast.bad ? " is-bad" : ""}`} type="button" tabIndex={-1} aria-hidden="true" onClick={() => setToast(null)}><b>{toast.bad ? "!" : "✓"}</b><span>{toast.text}</span></button>;
}
