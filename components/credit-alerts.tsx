"use client";

import { useState } from "react";
import { aiStart, messageKind, quotaStart } from "@/lib/news-looks";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type CreditMessage = { id: string; body: string };

/** Cartel de precaución: se están acabando los créditos o los correos. No es un mensaje pendiente: sale arriba en todas las pantallas. */
export default function CreditAlerts({ messages }: { messages: CreditMessage[] }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const kinds = (["ai", "quota"] as const).flatMap((kind) => {
    const all = messages.filter(({ id, body }) => messageKind(body) === kind && !hidden.includes(id));
    return all.length > 0 ? [{ kind, all }] : [];
  });

  // Se quita el último y los anteriores del mismo tipo: dicen lo mismo con datos viejos.
  async function dismiss(ids: string[]) {
    setErrorMessage("");
    const results = await Promise.all(ids.map((id) => getSupabaseBrowserClient()!.rpc("complete_staff_message", { p_message: id })));
    const failure = results.find(({ error }) => error)?.error;
    if (failure) {
      console.error("No se pudo quitar el aviso de créditos.", failure);
      return setErrorMessage("No se pudo quitar el aviso. Inténtalo otra vez.");
    }
    setHidden((current) => [...current, ...ids]);
    window.dispatchEvent(new Event("winkel-news"));
  }

  return kinds.map(({ kind, all }) => {
    const text = all[0].body.slice((kind === "ai" ? aiStart : quotaStart).length);
    const link = /https:\/\/\S+/.exec(text)?.[0];
    const empty = /se acabaron|límite del mes/i.test(text);
    // El enlace va en el botón, no escrito.
    const plain = text.replace(/(Para (recargar|subir de plan): )?https:\/\/\S+/g, "").replace(/:\s*(?=Después|$)/, ". ").trim();
    return (
      <section className={`credit-alert${empty ? " is-empty" : ""}`} role="alert" key={kind}>
        <svg className="credit-sign" viewBox="0 0 48 44" aria-hidden="true"><path d="M24 3 45 40H3L24 3Z" fill="#111" stroke="#111" strokeWidth="5" strokeLinejoin="round" /><path d="M24 15v12" stroke="#ffd21f" strokeWidth="5" strokeLinecap="round" /><circle cx="24" cy="34.5" r="2.8" fill="#ffd21f" /></svg>
        <div>
          <strong>¡Aviso! {empty ? "Se acabaron los" : "Quedan pocos"} {kind === "ai" ? "créditos" : "correos"}</strong>
          <p>{plain.charAt(0).toUpperCase() + plain.slice(1)}</p>
          {errorMessage && <p>{errorMessage}</p>}
          <span>
            {link && <a href={link} target="_blank" rel="noreferrer">{kind === "ai" ? "Recargar ahora" : "Subir de plan"}</a>}
            <button type="button" onClick={() => void dismiss(all.map(({ id }) => id))}>{kind === "ai" ? "Ya recargué" : "Entendido"}</button>
          </span>
        </div>
        <svg className="credit-battery" viewBox="0 0 64 34" aria-hidden="true"><rect x="2" y="2" width="54" height="30" rx="7" fill="none" stroke="#111" strokeWidth="4" /><path d="M61 12v10" stroke="#111" strokeWidth="5" strokeLinecap="round" />{!empty && <rect className="credit-charge" x="8" y="8" width="9" height="18" rx="2.5" fill="#c8102e" />}</svg>
      </section>
    );
  });
}
