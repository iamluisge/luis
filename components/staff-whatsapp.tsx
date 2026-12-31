"use client";

import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { formatPhone } from "@/lib/dominican-republic";
import { readStaffWhatsapps } from "@/lib/staff-whatsapps";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Sent = { state: string; id?: string; wait?: number; undelivered?: true };

const unavailable = "No se pudo enviar el código. Inténtalo otra vez.";
const problems: Record<string, string> = {
  phone: "El WhatsApp lleva 10 números, por ejemplo 809-555-0000.",
  taken: "Ese WhatsApp ya lo tiene otro empleado.",
  many: "Ya se enviaron muchos códigos hoy a ese número. Inténtalo mañana.",
  denied: "Tu sesión venció. Entra otra vez.",
  wrong: "Ese código no es. Revísalo y escríbelo otra vez.",
  expired: "Ese código ya no sirve. Pide otro.",
};
/** Los diez números, sin el 1 de delante. */
export const tenDigits = (phone: string) => phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** Le manda un código al WhatsApp del empleado y lo comprueba. "mine": es el de quien lo escribe; si no, lo está registrando la administración. */
export function WhatsappCode({ phone, mine = false, account, onPassed, onStuck }: { phone: string; mine?: boolean; account?: string; onPassed: () => void; /** El código no salió, o ya se pidió otra vez. */ onStuck?: () => void }) {
  const [sent, setSent] = useState<{ id: string; phone: string; undelivered: boolean } | null>(null);
  const [code, setCode] = useState("");
  const [left, setLeft] = useState(0);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState("");
  const digits = tenDigits(phone);
  // Si cambia el número, el código que se había enviado ya no es de este.
  const open = sent?.phone === digits ? sent : null;

  useEffect(() => {
    if (left <= 0) return;
    const timer = window.setTimeout(() => setLeft(left - 1), 1000);
    return () => window.clearTimeout(timer);
  }, [left]);

  async function send() {
    if (digits.length !== 10) return setProblem(problems.phone);
    setBusy(true);
    setProblem("");
    try {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/staff-whatsapp", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify({ phone: digits, account }) });
      const answer = await response.json() as Sent;
      if (answer.state === "sent" && answer.id) {
        setSent({ id: answer.id, phone: digits, undelivered: answer.undelivered === true });
        setLeft(answer.wait ?? 0);
        setCode("");
        if (answer.undelivered || open) onStuck?.();
      } else {
        setProblem(problems[answer.state] ?? unavailable);
        if (answer.state === "many" || answer.state === "failed") onStuck?.();
      }
    } catch (cause) {
      console.error("No se pudo pedir el código de WhatsApp.", cause);
      setProblem(unavailable);
      onStuck?.();
    }
    setBusy(false);
  }

  async function confirm(typed: string) {
    if (busy || !open) return;
    setBusy(true);
    setProblem("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("confirm_staff_whatsapp", { p_id: open.id, p_code: typed, p_mine: mine });
    setBusy(false);
    if (!error && data === "passed") return onPassed();
    if (error) reportBackground("No se pudo comprobar el código de WhatsApp.", error);
    setCode("");
    setProblem(error ? "No se pudo comprobar el código. Inténtalo otra vez." : problems[data as string]);
    if (data === "expired") setSent(null);
  }

  function type(value: string) {
    const typed = value.replace(/\D/g, "").slice(0, 6);
    setCode(typed);
    // Al completar los seis no hace falta tocar nada más.
    if (typed.length === 6 && typed !== code) void confirm(typed);
  }

  return (
    <div className="phone-check staff-whatsapp">
      {open && !open.undelivered && <p>{mine ? "Te enviamos un código por WhatsApp. Escríbelo aquí." : "Le enviamos un código a su WhatsApp. Pídeselo y escríbelo aquí."} <strong>{formatPhone(open.phone)}</strong></p>}
      {open?.undelivered && <p className="phone-check-problem">El mensaje no salió: revisa la conexión de WhaTicket y pide el código otra vez.</p>}
      {open && !open.undelivered && <label>Código de 6 números<input className="phone-check-code" inputMode="numeric" autoComplete="one-time-code" autoFocus placeholder="000000" value={code} onChange={(event) => type(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} /></label>}
      {problem && <p className="phone-check-problem" role="alert">{problem}</p>}
      {open
        ? <button className="phone-check-other" type="button" disabled={busy || left > 0} onClick={() => void send()}>{busy ? "Un momento…" : left > 0 ? <>Reenviar código en <span>{left}</span> s</> : "Reenviar código"}</button>
        : <button className="staff-button" type="button" disabled={busy || digits.length !== 10} onClick={() => void send()}>{busy ? "Enviando…" : "Enviar código por WhatsApp"}</button>}
    </div>
  );
}

/** La administración confirma ahí mismo el WhatsApp de un empleado: el código le llega a él, y ella lo escribe. */
export function ConfirmStaffWhatsapp({ account, onDone }: { account: string; onDone: () => Promise<void> }) {
  const [phone, setPhone] = useState("");
  const [problem, setProblem] = useState("");
  useEffect(() => {
    let active = true;
    void readStaffWhatsapps().then((list) => { const saved = list.find(({ id }) => id === account)?.whatsapp; if (active && saved) setPhone((typed) => typed || formatPhone(saved)); });
    return () => { active = false; };
  }, [account]);

  async function save() {
    setProblem("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_set_staff_whatsapp", { p_account: account, p_whatsapp: phone });
    if (!error) return onDone();
    console.error("No se pudo guardar el WhatsApp del empleado.", error);
    setProblem(error.message.includes("WHATSAPP_TAKEN") ? problems.taken : "El código es correcto, pero el número no se guardó. Inténtalo otra vez.");
  }

  return (
    <div className="staff-whatsapp-confirm">
      <label>WhatsApp del empleado<input type="tel" inputMode="tel" maxLength={20} placeholder="809-555-0000" value={phone} onChange={(event) => setPhone(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); }} /></label>
      <WhatsappCode phone={phone} account={account} onPassed={() => void save()} />
      {problem && <p className="phone-check-problem" role="alert">{problem}</p>}
    </div>
  );
}

const laterKey = "winkel-whatsapp-despues";

/** Al entrar, quien trabaja en la tienda y marca asistencia registra su WhatsApp y lo confirma. Es obligatorio: solo deja seguir si el código no le llega, y se le vuelve a pedir la próxima vez. */
export default function WhatsappGate({ onOpen }: { onOpen: (open: boolean) => void }) {
  const [phone, setPhone] = useState<string | null>(null);
  const [stuck, setStuck] = useState(false);
  const [done, setDone] = useState(false);

  useEffect(() => {
    if (window.sessionStorage.getItem(laterKey)) return;
    let active = true;
    const supabase = getSupabaseBrowserClient()!;
    void Promise.all([supabase.rpc("my_staff_whatsapp"), supabase.rpc("my_attendance")]).then(([{ data, error }, { data: attendance, error: attendanceError }]) => {
      if (error || attendanceError) return console.warn("No se pudo saber si su WhatsApp está confirmado.", error ?? attendanceError);
      // Los remotos y los deliveries no marcan almuerzo: no hay nada que avisarles.
      const { works, remote } = attendance as { works: boolean; remote?: number | null };
      if (!works || remote) return;
      const mine = data as { whatsapp: string | null; needed: boolean };
      if (active && mine.needed) setPhone(mine.whatsapp ? formatPhone(mine.whatsapp) : "");
    });
    return () => { active = false; };
  }, []);

  const open = phone !== null;
  useEffect(() => onOpen(open), [onOpen, open]);

  if (phone === null) return null;
  return (
    <div className="staff-dialog is-whatsapp">
      <div role="dialog" aria-modal="true" aria-labelledby="whatsapp-title">
        {done ? (
          <>
            <h2 id="whatsapp-title">✓ WhatsApp confirmado</h2>
            <p>Por ahí te avisaremos 5 minutos antes de que termine tu hora de almuerzo.</p>
            <button className="staff-button" type="button" autoFocus onClick={() => setPhone(null)}>Continuar</button>
          </>
        ) : (
          <>
            <h2 id="whatsapp-title">Registra tu WhatsApp</h2>
            <p>Es obligatorio para quienes trabajan en la tienda. Por ahí te avisaremos 5 minutos antes de que termine tu hora de almuerzo.</p>
            <label className="staff-field">Tu número de WhatsApp<input type="tel" inputMode="tel" autoComplete="tel-national" maxLength={20} placeholder="809-555-0000" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
            <WhatsappCode mine phone={phone} onPassed={() => setDone(true)} onStuck={() => setStuck(true)} />
            {stuck && <button className="phone-check-other" type="button" onClick={() => { window.sessionStorage.setItem(laterKey, "1"); setPhone(null); }}>No me llega el código: confirmarlo más tarde</button>}
          </>
        )}
      </div>
    </div>
  );
}
