"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatPhone } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** "wait": los segundos que faltan para poder pedirlo otra vez. "undelivered": WhatsApp no lo entregó. */
type Check = { id?: string; phone: string | null; wait?: number; passed?: true; undelivered?: true };
const store = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
const problems: Record<string, string> = {
  PHONE_TAKEN: "Ese teléfono ya pertenece a otra cuenta. Usa otro número o comunícate con Winkel.",
  INVALID_PHONE: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  EMAIL_CONFIRMED: "Tu correo ya está confirmado. Inicia sesión y ahí mismo cambias el número.",
  TOO_MANY: "Pediste muchos códigos hoy. Inténtalo mañana o escríbele a Winkel por WhatsApp.",
  wrong: "Ese código no es. Mira el mensaje de WhatsApp y escríbelo otra vez.",
  expired: "Ese código ya no sirve. Toca «Reenviar código» y te mandamos otro.",
};
const unavailable = "No pudimos enviarte el código ahora mismo. Inténtalo otra vez en un momento.";

async function ask(body: Record<string, unknown>) {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  const response = await fetch("/api/phone-check", { method: "POST", headers: { "Content-Type": "application/json", ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }) }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: string };
  if (answer.error === "ACCOUNT_REQUIRED") return { gone: true };
  if (!response.ok) throw new Error(problems[answer.error ?? ""] ?? unavailable);
  return answer;
}

/** La tienda le manda un código al WhatsApp del cliente, y él lo escribe aquí. Si se equivocó de número, lo cambia ahí mismo. */
export default function PhoneCheck({ account, onPassed, onGone, t }: { account: string; onPassed: () => void; /** El registro venció y la cuenta ya no existe. */ onGone?: () => void; t: Translate }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [code, setCode] = useState("");
  const [passed, setPassed] = useState(false);
  const [changing, setChanging] = useState(false);
  const [phone, setPhone] = useState("");
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [resent, setResent] = useState(false);
  const started = useRef("");
  const gone = useRef(onGone);
  gone.current = onGone;

  const send = useCallback(async (more: { phone?: string; again?: true } = {}) => {
    setBusy(true);
    setProblem("");
    setResent(false);
    try {
      const next = await ask({ account, ...more }) as unknown as Check & { gone?: true };
      if (next.gone) {
        if (gone.current) return gone.current();
        throw new Error(unavailable);
      }
      setCheck(next);
      setLeft(next.wait ?? 0);
      setChanging(false);
      setCode("");
      setResent(Boolean(more.again) && !next.undelivered);
      if (next.passed) setPassed(true);
    } catch (cause) {
      setProblem((cause as Error).message);
    }
    setBusy(false);
  }, [account]);
  useEffect(() => {
    if (started.current === account) return;
    started.current = account;
    void send();
  }, [account, send]);

  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);

  useEffect(() => { if (passed) onPassed(); }, [onPassed, passed]);

  async function confirm(typed: string) {
    if (busy || !check?.id) return;
    setBusy(true);
    setProblem("");
    setResent(false);
    try {
      const { state } = await ask({ check: check.id, code: typed });
      if (state === "passed") setPassed(true);
      else {
        setCode("");
        setProblem(problems[state as string] ?? unavailable);
      }
    } catch (cause) {
      setProblem((cause as Error).message);
    }
    setBusy(false);
  }
  function type(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    // Al completar los seis no hace falta tocar nada más.
    if (digits.length === 6 && digits !== code) void confirm(digits);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    if (changing || check?.phone === null) void send({ phone });
    else void confirm(code);
  }

  if (passed) return <section className="phone-check is-done" role="status"><strong>✓ {t("WhatsApp confirmado")}</strong></section>;
  return (
    <section className="phone-check">
      <strong>{t("Confirma tu WhatsApp")}</strong>
      {!check && !problem && <p>{t("Enviando el código…")}</p>}
      {check?.id && check.phone && !changing && (
        <>
          <p>{t("Te enviamos un código por WhatsApp al {phone}. Escríbelo aquí.", { phone: formatPhone(check.phone) })}</p>
          <form onSubmit={submit}>
            <label>{t("Código de 6 números")}<input className="phone-check-code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" value={code} onChange={(event) => type(event.target.value)} /></label>
            <button type="submit" disabled={busy || code.length < 6}>{busy ? t("Un momento…") : t("Confirmar")}</button>
          </form>
          {check.undelivered && <p>{t("Si no te llega, escríbele «Hola» a Winkel por WhatsApp y después toca «Reenviar código».")} <a href={`https://wa.me/${store}?text=Hola`} target="_blank" rel="noreferrer">{t("Abrir WhatsApp")}</a></p>}
          <button className="phone-check-other" type="button" disabled={busy || left > 0} onClick={() => void send({ again: true })}>{left > 0 ? t("Reenviar código en {seconds} s", { seconds: left }) : t("Reenviar código")}</button>
          {resent && <p role="status">{t("Te enviamos el código otra vez.")}</p>}
        </>
      )}
      {(check || problem) && (changing || check?.phone === null
        ? <form onSubmit={submit}><label>{t("Tu número de WhatsApp")}<input required type="tel" inputMode="numeric" autoComplete="tel" maxLength={20} placeholder="809-555-0000" value={phone} onChange={(event) => setPhone(event.target.value)} /></label><button type="submit" disabled={busy}>{busy ? t("Un momento…") : t("Usar este número")}</button>{check?.phone && <button className="phone-check-other" type="button" onClick={() => { setChanging(false); setProblem(""); }}>{t("Cancelar")}</button>}</form>
        : <button className="phone-check-change" type="button" onClick={() => { setChanging(true); setProblem(""); }}>{t("¿Lo escribiste mal? Cambiar número")}</button>)}
      {problem && <p className="phone-check-problem" role="alert">{t(problem)} {!check && <button type="button" disabled={busy} onClick={() => void send()}>{t("Reintentar")}</button>}</p>}
    </section>
  );
}
