"use client";

import { useCallback, useEffect, useState } from "react";
import NoticeCard from "@/components/notice-card";
import { reportBackground } from "@/lib/background-error";
import { cleanLink, defaultGroupLink, readWinBackList, winBackText } from "@/lib/win-back";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type State = { is_on: boolean; link: string; from_hour: number; to_hour: number; sundays: boolean; stopped_by_failures: boolean; total: number; waiting: number; sent: number; failed: number; skipped: number; last_sent: string | null };
const perHour = 25;
const hourName = (hour: number) => `${hour % 12 || 12}:00 ${hour < 12 ? "a. m." : "p. m."}`;
const count = (value: number) => value.toLocaleString("es-DO");

/** El mensaje a los clientes del sistema anterior que no han vuelto: 25 por hora. Solo lo maneja el dueño. */
export default function WinBack() {
  const [state, setState] = useState<State | null>(null);
  const [link, setLink] = useState("");
  const [from, setFrom] = useState(9);
  const [to, setTo] = useState(19);
  const [sundays, setSundays] = useState(false);
  const [phone, setPhone] = useState("");
  const [example, setExample] = useState(0);
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [testing, setTesting] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async (first = false) => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("win_back_state");
    if (error) {
      reportBackground("No se pudo cargar el mensaje a los clientes anteriores.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228150000_win_back.sql." : "No se pudo cargar. Recarga la página.");
    }
    const next = data as State;
    setState(next);
    if (!first) return;
    setLink(next.link || defaultGroupLink);
    setFrom(next.from_hour);
    setTo(next.to_hour);
    setSundays(next.sundays);
  }, []);
  useEffect(() => {
    void load(true);
    const timer = window.setInterval(() => void load(), 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function run(work: () => Promise<string>, isTest = false) {
    setBusy(true);
    setTesting(isTest);
    setNotice("");
    setErrorMessage("");
    try {
      setNotice(await work());
      await load();
    } catch (error) {
      console.error("Clientes anteriores.", error);
      const { message = "" } = error as { message?: string };
      setErrorMessage(message.includes("INVALID_LINK") ? "Ese enlace no es de un grupo ni de un canal de WhatsApp." : error instanceof Error ? message : "No se pudo guardar. Inténtalo otra vez.");
    }
    setBusy(false);
  }

  const importList = (file: File) => run(async () => {
    const rows = readWinBackList(await file.text());
    if (!rows?.length) throw new Error("Ese archivo no es la lista. Busca en Descargas «Clientes sin comprar desde octubre».");
    let added = 0;
    for (let at = 0; at < rows.length; at += 1000) {
      const { data, error } = await getSupabaseBrowserClient()!.rpc("win_back_import", { p_rows: rows.slice(at, at + 1000) });
      if (error) throw error;
      added += data as number;
    }
    return `Lista cargada: ${count(added)} clientes nuevos.${added < rows.length ? ` ${count(rows.length - added)} ya estaban o no tenían un teléfono válido.` : ""}`;
  });
  const test = () => run(async () => {
    const { data } = await getSupabaseBrowserClient()!.auth.getSession();
    const response = await fetch("/api/win-back", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify({ phone: phone.replace(/\D/g, "").slice(-10), name: "Luis", link, turn: example }) });
    const result = await response.json().catch(() => null) as { error?: string } | null;
    if (!response.ok) throw new Error(result?.error ?? "No se pudo enviar la prueba.");
    return "✓ WhaTicket aceptó la prueba. Mira ese WhatsApp; puede tardar un minuto.";
  }, true);
  const turnOn = (on: boolean) => run(async () => {
    const { error } = await getSupabaseBrowserClient()!.rpc("win_back_set", { p_on: on, p_link: cleanLink(link), p_from: from, p_to: to, p_sundays: sundays });
    if (error) throw error;
    setAsking(false);
    return on ? "Encendido. Puedes cerrar la página: los mensajes siguen saliendo solos." : "Detenido. No sale ninguno más hasta que lo enciendas.";
  });

  const days = state ? Math.ceil(state.waiting / ((to - from) * perHour)) : 0;
  const feedback = errorMessage ? <p className="staff-error" role="alert">{errorMessage}</p> : notice ? <p role="status"><strong>{notice}</strong></p> : null;
  return (
    <NoticeCard icon="back" className="win-back" title="Clientes que dejaron de comprar" lead="Los del sistema anterior. Se les pregunta por qué no han vuelto y se les deja el enlace del grupo. A cada uno se le escribe una sola vez: uno cada 2 minutos y 24 segundos, 25 por hora. Cada mensaje gasta un crédito de WhaTicket.">
      {!testing && feedback}
      {state && (
        <>
          <p><span className={`staff-pill${state.is_on ? " is-done" : " is-out"}`}>{state.is_on ? "Enviando" : "Apagado"}</span> {state.total === 0 ? "Todavía no hay una lista." : `${count(state.sent)} enviados · ${count(state.waiting)} por enviar${state.failed ? ` · ${count(state.failed)} no salieron` : ""}${state.skipped ? ` · ${count(state.skipped)} ya volvieron a comprar` : ""}`}{state.last_sent && ` · último: ${shortDate(state.last_sent)}`}</p>
          {state.stopped_by_failures && <p className="voucher-warning">Se detuvo solo porque fallaron 5 seguidos. Casi siempre es porque WhaTicket no tiene créditos o se desconectó. Revísalo antes de encenderlo otra vez.</p>}
          {state.is_on ? <button className="staff-button" type="button" disabled={busy} onClick={() => void turnOn(false)}>Detener</button> : (
            <>
              <label className="staff-field">{state.total === 0 ? "1. Sube la lista: está en Descargas, «Clientes sin comprar desde octubre»" : "Agregar otra lista"}<input type="file" accept=".csv" disabled={busy} onChange={(event) => { const file = event.currentTarget.files?.[0]; event.currentTarget.value = ""; if (file) void importList(file); }} /></label>
              <label className="staff-field">Enlace del grupo o canal<input type="url" value={link} onChange={(event) => setLink(event.target.value)} /></label>
              <div className="win-back-hours">
                <label className="staff-field">Desde<select value={from} onChange={(event) => setFrom(Number(event.target.value))}>{[7, 8, 9, 10, 11, 12].map((hour) => <option key={hour} value={hour}>{hourName(hour)}</option>)}</select></label>
                <label className="staff-field">Hasta<select value={to} onChange={(event) => setTo(Number(event.target.value))}>{[14, 15, 16, 17, 18, 19, 20, 21].map((hour) => <option key={hour} value={hour}>{hourName(hour)}</option>)}</select></label>
                <label className="staff-check"><input type="checkbox" checked={sundays} onChange={(event) => setSundays(event.target.checked)} /> También los domingos</label>
              </div>
              <p className="inactive-example" translate="no">{winBackText("María", cleanLink(link), example)}</p>
              <button className="staff-button is-light" type="button" onClick={() => setExample((current) => (current + 1) % 4)}>Ver otra versión</button>
              <div className="win-back-hours">
                <label className="staff-field">Mándame una prueba a este WhatsApp<input type="tel" inputMode="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
                <button className="staff-button is-light" type="button" disabled={busy || phone.replace(/\D/g, "").length < 10} onClick={() => void test()}>{busy && testing ? "Enviando…" : "Enviar prueba"}</button>
              </div>
              {testing && feedback}
              {state.waiting > 0 && (asking
                ? <div className="voucher-warning"><p><strong>Se les va a escribir a {count(state.waiting)} clientes</strong>, unos {count((to - from) * perHour)} al día, durante {days === 1 ? "1 día" : `unos ${count(days)} días`}. Aunque vayan despacio, WhatsApp puede bloquear el número que los manda. Hacen falta {count(state.waiting)} créditos en WhaTicket.</p><div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void turnOn(true)}>Sí, empezar a enviar</button><button className="staff-button is-light" type="button" onClick={() => setAsking(false)}>Todavía no</button></div></div>
                : <button className="staff-button" type="button" disabled={busy} onClick={() => setAsking(true)}>Encender</button>)}
            </>
          )}
        </>
      )}
    </NoticeCard>
  );
}
