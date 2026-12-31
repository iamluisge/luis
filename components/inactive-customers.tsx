"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import NoticeCard from "@/components/notice-card";
import { reportBackground } from "@/lib/background-error";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { inactiveText } from "@/lib/reminders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Status = { is_on: boolean; per_day: number; waiting: number; sent: { id: string; name: string; phone: string | null; sent_at: string; came_back: boolean }[] };

/** El mensaje de Winky a quien lleva 15 días sin comprar. Sale con la tarea de cada mañana. */
export default function InactiveCustomers() {
  const [status, setStatus] = useState<Status | null>(null);
  const [perDay, setPerDay] = useState("");
  const [example, setExample] = useState(0);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("inactive_status");
    if (error) {
      reportBackground("No se pudieron cargar los clientes sin comprar.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261226350000_points_and_coupons.sql." : "No se pudieron cargar los clientes sin comprar.");
    }
    setStatus(data as Status);
    setPerDay(String((data as Status).per_day));
  }, []);
  useEffect(() => { void load(); }, [load]);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!status) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("set_inactive_messages", { p_on: !status.is_on, p_per_day: Number(perDay) });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar.", error);
      return setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
    }
    setNotice(status.is_on ? "Apagado: no se enviarán más mensajes." : "Encendido: los primeros mensajes salen mañana sobre las 9:00 a. m.");
    void load();
  }

  return (
    <NoticeCard icon="heart" className="inactive-customers" title="Clientes con 15 días sin comprar" lead="Winky les pregunta por WhatsApp qué pasó y si hicimos algo mal. A cada cliente se le escribe una sola vez; si vuelve a comprar y se pierde otros 15 días, le escribe de nuevo.">
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {status && (
        <>
          <p><span className={`staff-pill${status.is_on ? " is-done" : " is-out"}`}>{status.is_on ? "Encendido" : "Apagado"}</span> {status.waiting === 0 ? "Ahora mismo no hay a quién escribirle." : `${status.waiting} ${status.waiting === 1 ? "cliente está" : "clientes están"} en espera de su mensaje.`}</p>
          <form className="payment-credit-form" onSubmit={(event) => void save(event)}>
            {!status.is_on && <label className="staff-field">Cuántos mensajes al día, como máximo<input required type="number" inputMode="numeric" min={1} max={50} step={1} value={perDay} onChange={(event) => setPerDay(event.target.value)} /></label>}
            <button className={`staff-button${status.is_on ? " is-light" : ""}`} type="submit" disabled={busy}>{status.is_on ? "Apagar" : "Encender"}</button>
          </form>
          {!status.is_on && <p className="voucher-warning">Tu WhatsApp está conectado por código QR. Si salen muchos mensajes de golpe, WhatsApp puede bloquear el número: es mejor dejarlo en 10 al día.</p>}
          {notice && <p role="status"><strong>{notice}</strong></p>}
          <details>
            <summary>Ver los mensajes</summary>
            <p className="inactive-example">{inactiveText("María", example)}</p>
            <button className="staff-button is-light" type="button" onClick={() => setExample((current) => current + 1)}>Ver otro</button>
          </details>
          {status.sent.length > 0 && (
            <details>
              <summary>A quién se le escribió</summary>
              <ul className="staff-list">{status.sent.map((customer) => <li key={customer.id}><span><strong>{customer.name}</strong><br /><small>{customer.phone && formatPhone(customer.phone)} · {shortDate(customer.sent_at)}</small></span>{customer.came_back && <span className="staff-pill is-done">Volvió a pedir</span>}</li>)}</ul>
            </details>
          )}
        </>
      )}
    </NoticeCard>
  );
}
