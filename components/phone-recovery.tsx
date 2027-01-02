"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { formatPhone } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";

/** Lo que ya estaba guardado en la cuenta. Solo llega con el código correcto. */
export type SavedData = { email: string | null } & Partial<Record<"full_name" | "first_name" | "last_name" | "province" | "municipality" | "sector" | "address", string | null>>;
export type Recovery = { id: string; code: string; phone: string; /** El número es de alguien del equipo: abre una cuenta de cliente aparte. */ fresh?: true; saved: SavedData };

const store = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
const unavailable = "No pudimos enviarte el código ahora mismo. Inténtalo otra vez en un momento.";
export const recoveryProblems: Record<string, string> = {
  phone: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  many: "Pediste muchos códigos hoy. Inténtalo mañana o escríbele a Winkel por WhatsApp.",
  help: "Esa cuenta no se puede recuperar por aquí. Escríbele a Winkel por WhatsApp y te ayudamos.",
  wrong: "Ese código no es. Mira el mensaje de WhatsApp y escríbelo otra vez.",
  expired: "Ese código ya no sirve. Pide otro y te lo mandamos.",
  taken: "Ese correo ya lo usa otra cuenta. Escribe otro correo.",
  email: "Revisa el correo electrónico.",
  password: "Esa contraseña es muy fácil de adivinar. Prueba con otra.",
  data: "Completa todos los datos marcados con asterisco.",
  consent: "Marca las dos casillas para crear tu cuenta.",
};

type Answer = { state: string; id?: string; wait?: number; undelivered?: true; fresh?: true; saved?: SavedData };
export async function askRecovery(body: Record<string, unknown>): Promise<Answer> {
  const response = await fetch("/api/phone-recovery", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) }).catch(() => null);
  return await response?.json().catch(() => null) ?? { state: "failed" };
}

/** El cliente ya tiene cuenta y solo se acuerda de su teléfono: le llega un código a ese WhatsApp y lo escribe aquí. */
export default function PhoneRecovery({ phone, onPassed, onCancel, t }: { phone: string; onPassed: (recovery: Recovery) => void; onCancel: () => void; t: Translate }) {
  const [check, setCheck] = useState<Answer | null>(null);
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [resent, setResent] = useState(false);
  const started = useRef(false);

  const send = useCallback(async (id?: string) => {
    setBusy(true);
    setProblem("");
    setResent(false);
    const next = await askRecovery({ phone, id });
    if (next.state === "sent" && next.id) {
      setCheck(next);
      setLeft(next.wait ?? 0);
      setCode("");
      setResent(Boolean(id) && !next.undelivered);
    } else setProblem(recoveryProblems[next.state] ?? unavailable);
    setBusy(false);
  }, [phone]);
  useEffect(() => {
    if (started.current) return;
    started.current = true;
    void send();
  }, [send]);

  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);

  async function confirm(typed: string) {
    if (busy || !check?.id) return;
    setBusy(true);
    setProblem("");
    setResent(false);
    const { state, saved, fresh } = await askRecovery({ id: check.id, code: typed });
    setBusy(false);
    if (state === "passed" && saved) return onPassed({ id: check.id, code: typed, phone, fresh, saved });
    setCode("");
    if (state === "expired") setLeft(0);
    setProblem(recoveryProblems[state] ?? "No pudimos comprobar el código. Inténtalo otra vez.");
  }
  function type(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    // Al completar los seis no hace falta tocar nada más.
    if (digits.length === 6 && digits !== code) void confirm(digits);
  }
  function submit(event: FormEvent) {
    event.preventDefault();
    void confirm(code);
  }

  return (
    <section className="phone-check">
      <strong>{t("Recupera tu cuenta con tu WhatsApp")}</strong>
      {!check && !problem && <p>{t("Enviando el código…")}</p>}
      {check && (
        <>
          <p>{t("Te enviamos un código por WhatsApp al {phone}. Escríbelo aquí.", { phone: formatPhone(phone) })}</p>
          <form onSubmit={submit}>
            <label>{t("Código de 6 números")}<input className="phone-check-code" required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" value={code} onChange={(event) => type(event.target.value)} /></label>
            <button type="submit" disabled={busy || code.length < 6}>{busy ? t("Un momento…") : t("Confirmar")}</button>
          </form>
          {check.undelivered && <p>{t("Si no te llega, escríbele «Hola» a Winkel por WhatsApp y después toca «Reenviar código».")} <a href={`https://wa.me/${store}?text=Hola`} target="_blank" rel="noreferrer">{t("Abrir WhatsApp")}</a></p>}
          <button className="phone-check-other" type="button" disabled={busy || left > 0} onClick={() => void send(check.id)}>{left > 0 ? t("Reenviar código en {seconds} s", { seconds: left }) : t("Reenviar código")}</button>
          {resent && <p role="status">{t("Te enviamos el código otra vez.")}</p>}
        </>
      )}
      {problem && <p className="phone-check-problem" role="alert">{t(problem)} {!check && <button type="button" disabled={busy} onClick={() => void send()}>{t("Reintentar")}</button>}</p>}
      <button className="phone-check-other" type="button" onClick={onCancel}>{t("Volver")}</button>
    </section>
  );
}
