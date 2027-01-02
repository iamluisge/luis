"use client";

import { useEffect, useState, type FormEvent } from "react";
import type { Translate } from "@/lib/i18n";

type Answer = { state?: string };
async function ask(body: Record<string, unknown>) {
  const response = await fetch("/api/email-check", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return (await response?.json().catch(() => null) as Answer | null)?.state ?? "failed";
}
const problems: Record<string, string> = {
  email: "Revisa el correo electrónico.",
  taken: "Ese correo ya lo usa otra cuenta. Escribe otro correo.",
  many: "Pediste muchos enlaces hoy. Inténtalo mañana o escríbele a Winkel por WhatsApp.",
};
const failed = "No pudimos enviarte el enlace ahora mismo. Inténtalo otra vez en un momento.";

/** La cuenta nueva que falta confirmar: le reenvía el enlace, o lo manda a otro correo si se equivocó al escribirlo. */
export default function PendingEmail({ account, email, onChanged, onGone, onConfirmed, t }: { account: string; /** Vacío si no se sabe a cuál se mandó. */ email: string; onChanged: (email: string) => void; /** El registro venció y la cuenta ya no existe. */ onGone: () => void; onConfirmed: () => void; t: Translate }) {
  const [changing, setChanging] = useState(false);
  const [typed, setTyped] = useState("");
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");
  /** Entre un enlace y otro pasa un minuto: el correo nuevo se guarda solo en cuanto se pueda. */
  const [waiting, setWaiting] = useState("");

  function settle(state: string, next: string) {
    setNote("");
    setProblem("");
    if (state === "unknown") return onGone();
    if (state === "confirmed") return onConfirmed();
    if (state === "wait") return next ? setWaiting(next) : setNote("Espera un minuto antes de pedir otro enlace.");
    setWaiting("");
    if (state !== "sent") return setProblem(problems[state] ?? failed);
    if (next) {
      onChanged(next);
      setChanging(false);
      setTyped("");
    }
    setNote("Enviamos otro enlace de verificación. Revisa tu correo y spam.");
  }
  useEffect(() => {
    if (!waiting) return;
    let active = true;
    const timer = window.setInterval(() => void ask({ account, change: waiting }).then((state) => { if (active && state !== "wait") settle(state, waiting); }), 6000);
    return () => { active = false; window.clearInterval(timer); };
    // Solo depende de a qué correo está esperando mandar.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [account, waiting]);

  async function resend() {
    setBusy(true);
    settle(await ask({ account }), "");
    setBusy(false);
  }
  async function change(event: FormEvent) {
    event.preventDefault();
    const next = typed.trim().toLowerCase();
    setBusy(true);
    settle(await ask({ account, change: next }), next);
    setBusy(false);
  }

  return (
    <section className="phone-check">
      <strong>{t("Confirma tu correo")}</strong>
      <p>{email ? t("Te enviamos un enlace al correo {email}. Ábrelo para confirmar. Revisa también el spam.", { email }) : t("Te enviamos un enlace al correo. Ábrelo para confirmar. Revisa también el spam.")}</p>
      <p>{t("Puedes abrirlo en tu teléfono o en otro equipo: al confirmarlo, esta página entra sola en tu cuenta.")}</p>
      {waiting ? <p role="status">{t("Un momento: en menos de un minuto enviamos el enlace a {email}. No cierres esta página.", { email: waiting })}</p> : changing ? (
        <form onSubmit={(event) => void change(event)}>
          <label>{t("Escribe tu correo correcto")}<input required type="email" autoComplete="email" maxLength={200} value={typed} onChange={(event) => setTyped(event.target.value)} autoFocus /></label>
          <button type="submit" disabled={busy}>{busy ? t("Un momento…") : t("Usar este correo")}</button>
          <button className="phone-check-other" type="button" onClick={() => { setChanging(false); setProblem(""); }}>{t("Cancelar")}</button>
        </form>
      ) : (
        <>
          <button className="phone-check-main" type="button" disabled={busy} onClick={() => void resend()}>{busy ? t("Un momento…") : t("Reenviar verificación")}</button>
          <button className="phone-check-change" type="button" onClick={() => { setChanging(true); setNote(""); setProblem(""); }}>{t("¿Lo escribiste mal? Cambiar correo")}</button>
        </>
      )}
      {note && <p role="status">✓ {t(note)}</p>}
      {problem && <p className="phone-check-problem" role="alert">{t(problem)}</p>}
    </section>
  );
}
