"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { formatPhone } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";
import { phoneCheckText } from "@/lib/phone-check";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Check = { id?: string; phone: string | null; code?: string; passed?: true };
const store = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
const lookEveryMs = 4_000;
const problems: Record<string, string> = {
  PHONE_TAKEN: "Ese teléfono ya pertenece a otra cuenta. Usa otro número o comunícate con Winkel.",
  INVALID_PHONE: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  TOO_MANY: "Pediste muchos códigos hoy. Inténtalo mañana o escríbele a Winkel por WhatsApp.",
};
const unavailable = "No pudimos comprobar tu WhatsApp ahora mismo. Inténtalo otra vez en un momento.";

async function ask(body: Record<string, string>) {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  const response = await fetch("/api/phone-check", { method: "POST", headers: { "Content-Type": "application/json", ...(data.session && { Authorization: `Bearer ${data.session.access_token}` }) }, body: JSON.stringify(body) });
  const answer = await response.json().catch(() => ({})) as Record<string, unknown> & { error?: string };
  if (!response.ok) throw new Error(problems[answer.error ?? ""] ?? unavailable);
  return answer;
}

/** El cliente envía un código a la tienda desde su WhatsApp, y la página lo confirma sola al llegar. "canChange": ya entró en su cuenta y puede poner otro número. */
export default function PhoneCheck({ account, canChange, onPassed, t }: { account: string; canChange: boolean; onPassed: () => void; t: Translate }) {
  const [check, setCheck] = useState<Check | null>(null);
  const [passed, setPassed] = useState(false);
  const [opened, setOpened] = useState(false);
  const [changing, setChanging] = useState(false);
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");

  const start = useCallback(async (other?: string) => {
    setBusy(true);
    setProblem("");
    try {
      const next = await ask({ account, ...(other && { phone: other }) }) as unknown as Check;
      setCheck(next);
      setChanging(false);
      if (next.passed) setPassed(true);
    } catch (cause) {
      setProblem((cause as Error).message);
    }
    setBusy(false);
  }, [account]);
  useEffect(() => void start(), [start]);

  const id = check?.id;
  useEffect(() => {
    if (!id || passed) return;
    let active = true;
    let looking = false;
    async function look() {
      if (looking || document.visibilityState !== "visible") return;
      looking = true;
      try {
        const { state } = await ask({ check: id! });
        if (!active) return;
        setProblem("");
        if (state === "passed") setPassed(true);
        if (state === "expired") void start();
      } catch (cause) {
        if (active) setProblem((cause as Error).message);
      } finally {
        looking = false;
      }
    }
    void look();
    const timer = window.setInterval(() => void look(), lookEveryMs);
    const back = () => void look();
    document.addEventListener("visibilitychange", back);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [id, passed, start]);

  useEffect(() => { if (passed) onPassed(); }, [onPassed, passed]);

  function change(event: FormEvent) {
    event.preventDefault();
    void start(phone);
  }

  if (passed) return <section className="phone-check is-done" role="status"><strong>✓ {t("WhatsApp confirmado")}</strong></section>;
  const message = check?.code ? phoneCheckText(check.code) : "";
  return (
    <section className="phone-check">
      <strong>{t("Confirma tu WhatsApp")}</strong>
      {!check && !problem && <p>{t("Un momento…")}</p>}
      {check?.code && check.phone && !changing && (
        <>
          <p>{t("Toca el botón y envía el mensaje, que ya sale escrito. Tiene que ser desde el WhatsApp del {phone}.", { phone: formatPhone(check.phone) })}</p>
          <p className="phone-check-code"><small>{t("Tu código")}</small><b>{check.code}</b></p>
          <a className="phone-check-send" href={`https://wa.me/${store}?text=${encodeURIComponent(message)}`} target="_blank" rel="noreferrer" onClick={() => setOpened(true)}>{t("Enviar mi código por WhatsApp")}</a>
          <small>{t("¿Estás en una computadora? Envía el código {code} desde tu teléfono al WhatsApp {store}.", { code: check.code, store: formatPhone(store.replace(/^1(?=\d{10}$)/, "")) })}</small>
          {opened && <p className="phone-check-wait" role="status"><span aria-hidden="true" />{t("Esperando tu mensaje… Esta página lo confirma sola.")}</p>}
        </>
      )}
      {canChange && (check || problem) && (changing || check?.phone === null
        ? <form onSubmit={change}><label>{t("Tu número de WhatsApp")}<input required type="tel" inputMode="numeric" autoComplete="tel" maxLength={20} placeholder="809-555-0000" value={phone} onChange={(event) => setPhone(event.target.value)} /></label><button type="submit" disabled={busy}>{busy ? t("Un momento…") : t("Usar este número")}</button></form>
        : <button className="phone-check-other" type="button" onClick={() => { setChanging(true); setProblem(""); }}>{t("Usar otro número")}</button>)}
      {problem && <p className="phone-check-problem" role="alert">{t(problem)} {!check && <button type="button" disabled={busy} onClick={() => void start()}>{t("Reintentar")}</button>}</p>}
    </section>
  );
}
