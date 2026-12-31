"use client";

import { useEffect, useState, type FormEvent } from "react";
import CustomerFields, { Must } from "@/components/customer-fields";
import { reportBackground } from "@/lib/background-error";
import { areaCodes, customerPhone, emptyCustomer, formatPhone, zones } from "@/lib/dominican-republic";
import type { Translate } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Saved = Record<"email" | "phone" | "first_name" | "last_name" | "province" | "municipality" | "sector" | "address", string | null>;
type Kind = "phone" | "email";
type Answer = { state: string; id?: string; wait?: number; target?: string; undelivered?: true };

const store = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
const problems: Record<string, string> = {
  phone: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  email: "Revisa el correo electrónico.",
  many: "Hiciste muchos intentos hoy. Prueba mañana o escríbele a Winkel por WhatsApp.",
  wrong: "Ese código no es. Míralo otra vez en el mensaje y escríbelo de nuevo.",
  expired: "Ese código ya no sirve. Pide otro y te lo mandamos.",
  account: "Tu sesión se cerró. Entra otra vez en tu cuenta.",
};
const taken: Record<Kind, string> = {
  phone: "Ese número de teléfono ya está registrado en Winkel. Usa otro.",
  email: "Ese correo ya está registrado en Winkel. Usa otro.",
};
const same: Record<Kind, string> = { phone: "Ese ya es el teléfono de tu cuenta.", email: "Ese ya es el correo de tu cuenta." };

async function ask(body: Record<string, unknown>): Promise<Answer> {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  const response = await fetch("/api/account-change", {
    method: "POST",
    headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` },
    body: JSON.stringify(body),
  }).catch(() => null);
  return await response?.json().catch(() => null) ?? { state: "failed" };
}

/** Cambiar el correo o el teléfono: no queda cambiado hasta escribir el código que llega al nuevo. */
function ContactChange({ kind, current, onChanged, t }: { kind: Kind; current: string | null; onChanged: (target: string) => void; t: Translate }) {
  const [open, setOpen] = useState(false);
  const [email, setEmail] = useState("");
  const [areaCode, setAreaCode] = useState("");
  const [number, setNumber] = useState("");
  const [sent, setSent] = useState<Answer | null>(null);
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);

  function setPhone(text: string) {
    const digits = text.replace(/\D/g, "");
    const complete = digits.match(/^1?(809|829|849)(\d{7})$/);
    if (complete) setAreaCode(complete[1]);
    setNumber(complete ? complete[2] : digits.slice(0, 7));
  }

  async function send() {
    if (busy) return;
    const target = kind === "email" ? email.trim() : customerPhone({ ...emptyCustomer, areaCode, phoneNumber: number });
    setProblem("");
    if (!target) return setProblem(problems[kind]);
    setBusy(true);
    const next = await ask({ kind, target });
    setBusy(false);
    if (next.state === "sent" && next.id) {
      setSent(next);
      setLeft(next.wait ?? 0);
      setCode("");
    } else setProblem(next.state === "taken" ? taken[kind] : next.state === "same" ? same[kind] : problems[next.state] ?? "No pudimos enviarte el código ahora mismo. Inténtalo otra vez en un momento.");
  }
  async function confirm(typed: string) {
    if (busy || !sent?.id) return;
    setBusy(true);
    setProblem("");
    const next = await ask({ id: sent.id, code: typed });
    setBusy(false);
    if (next.state === "passed" && next.target) {
      close();
      setDone(true);
      return onChanged(next.target);
    }
    setCode("");
    if (next.state === "expired") setLeft(0);
    setProblem(next.state === "taken" ? taken[kind] : problems[next.state] ?? "No pudimos comprobar el código. Inténtalo otra vez.");
  }
  function type(value: string) {
    const digits = value.replace(/\D/g, "").slice(0, 6);
    setCode(digits);
    // Al completar los seis no hace falta tocar nada más.
    if (digits.length === 6 && digits !== code) void confirm(digits);
  }
  function close() {
    setOpen(false);
    setSent(null);
    setEmail("");
    setAreaCode("");
    setNumber("");
    setProblem("");
  }

  const shown = kind === "phone" ? formatPhone(current ?? "") : current ?? "";
  if (!open) {
    return (
      <div className="contact-row">
        <span><small>{t(kind === "phone" ? "Teléfono (WhatsApp)" : "Correo electrónico")}</small><strong>{shown}</strong>{done && <em role="status">✓ {t("Confirmado y guardado")}</em>}</span>
        <button type="button" onClick={() => { setDone(false); setOpen(true); }}>{t("Cambiar")}</button>
      </div>
    );
  }
  return (
    <section className="phone-check">
      <strong>{t(kind === "phone" ? "Cambiar mi teléfono" : "Cambiar mi correo")}</strong>
      {!sent ? (
        <form onSubmit={(event: FormEvent) => { event.preventDefault(); void send(); }}>
          {kind === "email"
            ? <label><Must>{t("Correo nuevo")}</Must><input autoFocus required type="email" maxLength={200} autoComplete="email" value={email} onChange={(event) => setEmail(event.target.value)} /></label>
            : <div className="phone-fields">
              <label><Must>{t("Código de área")}</Must><select required value={areaCode} onChange={(event) => setAreaCode(event.target.value)}><option value="" disabled>{t("Elige")}</option>{areaCodes.map((area) => <option key={area}>{area}</option>)}</select></label>
              <label><Must>{t("Teléfono (7 dígitos)")}</Must><input autoFocus required type="tel" inputMode="numeric" autoComplete="tel-local" pattern="[0-9]{7}" title={t("Escribe los 7 dígitos del teléfono.")} placeholder="1234567" value={number} onChange={(event) => setPhone(event.target.value)} /></label>
            </div>}
          <p>{t(kind === "phone" ? "Te enviaremos un código a ese WhatsApp para confirmar que es tuyo." : "Te enviaremos un código a ese correo para confirmar que es tuyo.")}</p>
          <button type="submit" disabled={busy}>{t(busy ? "Un momento…" : "Enviar código")}</button>
        </form>
      ) : (
        <>
          <p>{kind === "phone" ? t("Te enviamos un código por WhatsApp al {phone}. Escríbelo aquí.", { phone: formatPhone(sent.target ?? "") }) : t("Te enviamos un código a {email}. Escríbelo aquí. Si no lo ves, busca en Spam.", { email: sent.target ?? "" })}</p>
          <form onSubmit={(event: FormEvent) => { event.preventDefault(); void confirm(code); }}>
            <label>{t("Código de 6 números")}<input className="phone-check-code" autoFocus required inputMode="numeric" autoComplete="one-time-code" pattern="[0-9]{6}" placeholder="000000" value={code} onChange={(event) => type(event.target.value)} /></label>
            <button type="submit" disabled={busy || code.length < 6}>{t(busy ? "Un momento…" : "Confirmar")}</button>
          </form>
          {sent.undelivered && (kind === "phone"
            ? <p>{t("Si no te llega, escríbele «Hola» a Winkel por WhatsApp y después toca «Reenviar código».")} <a href={`https://wa.me/${store}?text=Hola`} target="_blank" rel="noreferrer">{t("Abrir WhatsApp")}</a></p>
            : <p>{t("El correo no salió. Revisa que esté bien escrito y toca «Reenviar código».")}</p>)}
          <button className="phone-check-other" type="button" disabled={busy || left > 0} onClick={() => void send()}>{left > 0 ? t("Reenviar código en {seconds} s", { seconds: left }) : t("Reenviar código")}</button>
        </>
      )}
      {problem && <p className="phone-check-problem" role="alert">{t(problem)}</p>}
      <button className="phone-check-other" type="button" onClick={close}>{t("Cancelar")}</button>
    </section>
  );
}

/** «Modificar mis datos»: el nombre y la dirección se guardan al momento; el correo y el teléfono, al confirmarlos. */
export default function EditAccount({ onName, onEmail, onSaved, t }: { onName: (fullName: string) => void; onEmail: (email: string) => void; /** Cambió algo: el envío y la fecha de entrega dependen de la dirección. */ onSaved: () => void; t: Translate }) {
  const [saved, setSaved] = useState<Saved | null>(null);
  const [form, setForm] = useState(emptyCustomer);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [problem, setProblem] = useState("");
  const [turn, setTurn] = useState(0);

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("my_account_data").then(({ data, error }) => {
      if (!active) return;
      if (error || !data) {
        reportBackground("No se pudieron cargar los datos de la cuenta.", error);
        return setProblem("No se pudieron cargar tus datos.");
      }
      const found = data as Saved;
      // Una zona que ya no está en la lista se elige de nuevo.
      const placed = found.province && found.municipality && zones[found.province]?.includes(found.municipality);
      setProblem("");
      setSaved(found);
      setForm({ ...emptyCustomer, firstName: found.first_name ?? "", lastName: found.last_name ?? "", province: placed ? found.province! : "", municipality: placed ? found.municipality! : "", sector: found.sector ?? "", address: found.address ?? "" });
    });
    return () => { active = false; };
  }, [turn]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    setNotice("");
    setProblem("");
    if (!form.province || !form.municipality) return setProblem("Elige tu provincia y tu municipio.");
    setBusy(true);
    const { error } = await getSupabaseBrowserClient()!.rpc("save_my_account_data", {
      p_data: { first_name: form.firstName.trim(), last_name: form.lastName.trim(), province: form.province, municipality: form.municipality, sector: form.sector.trim(), address: form.address.trim() },
    });
    setBusy(false);
    if (error) {
      console.error("No se pudieron guardar los datos de la cuenta.", error);
      return setProblem(error.message.includes("INVALID_DATA") || error.code === "23514" ? "Completa todos los datos marcados con asterisco." : "No se pudieron guardar tus datos. Inténtalo otra vez.");
    }
    setNotice("Tus datos quedaron guardados.");
    onName(`${form.firstName.trim()} ${form.lastName.trim()}`);
    onSaved();
  }

  if (!saved) return <div className="account-edit">{problem ? <p className="account-message account-error" role="alert">{t(problem)} <button type="button" onClick={() => setTurn(turn + 1)}>{t("Reintentar")}</button></p> : <p>{t("Cargando…")}</p>}</div>;
  return (
    <div className="account-edit">
      <ContactChange kind="phone" current={saved.phone} onChanged={(phone) => { setSaved({ ...saved, phone }); onSaved(); }} t={t} />
      <ContactChange kind="email" current={saved.email} onChanged={(email) => { setSaved({ ...saved, email }); onEmail(email); }} t={t} />
      <form className="order-form account-form" onSubmit={(event) => void save(event)}>
        <CustomerFields value={form} onChange={(next) => { setForm(next); setNotice(""); }} t={t} hidePhone />
        <button className="primary-button checkout-button" type="submit" disabled={busy}>{t(busy ? "Un momento…" : "Guardar mis datos")}</button>
        {notice && <p className="account-message account-success" role="status">✓ {t(notice)}</p>}
        {problem && <p className="account-message account-error" role="alert">{t(problem)}</p>}
      </form>
    </div>
  );
}
