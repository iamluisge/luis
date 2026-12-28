"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { reportBackground } from "@/lib/background-error";
import { loadWaiting } from "@/lib/staff-news";
import type { WaitingCustomer } from "@/lib/waiting";

const spans = { all: { label: "Todos", from: 0, to: Infinity }, day: { label: "Menos de 1 día", from: 0, to: 24 }, days: { label: "De 1 a 3 días", from: 24, to: 72 }, long: { label: "Más de 3 días", from: 72, to: Infinity } } as const;
type Span = keyof typeof spans;
const hoursSince = (date: string) => (Date.now() - Date.parse(date)) / 3_600_000;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
function waitText(date: string) {
  const hours = Math.floor(hoursSince(date));
  const days = Math.floor(hours / 24);
  if (days === 0) return `${hours} horas`;
  const rest = hours % 24;
  return `${days} ${days === 1 ? "día" : "días"}${days < 7 && rest > 0 ? ` y ${rest} h` : ""}`;
}

/** Clientes de WhatsApp a los que nadie les ha contestado en 8 horas o más. */
export default function AdminWaiting() {
  const staff = useStaff();
  const allowed = staff.role === "admin" || staff.role === "seller";
  const [customers, setCustomers] = useState<WaitingCustomer[] | null>(null);
  const [span, setSpan] = useState<Span>("all");
  const [seller, setSeller] = useState("");
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async (fresh: boolean) => {
    setBusy(true);
    try {
      setCustomers(await loadWaiting(fresh));
      setErrorMessage("");
    } catch (error) {
      reportBackground("No se pudieron cargar los clientes que esperan.", error);
      setErrorMessage(error instanceof Error ? error.message : "No se pudieron cargar los clientes. Inténtalo otra vez.");
    }
    setBusy(false);
  }, []);
  useEffect(() => {
    if (!allowed) return;
    void load(true);
    // Al volver de WhaTicket, los ya contestados salen de la lista.
    const refresh = () => void load(true);
    const timer = window.setInterval(refresh, 120_000);
    window.addEventListener("focus", refresh);
    window.addEventListener("online", refresh);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", refresh);
      window.removeEventListener("online", refresh);
    };
  }, [allowed, load]);
  if (!allowed) return <p>Tu puesto no atiende clientes por WhatsApp.</p>;

  const inSpan = (customer: WaitingCustomer, name: Span) => hoursSince(customer.since) >= spans[name].from && hoursSince(customer.since) < spans[name].to;
  const sellers = [...new Set((customers ?? []).map((customer) => customer.seller ?? "Sin asignar"))].sort();
  const words = plain(search.trim());
  const shown = (customers ?? []).filter((customer) => inSpan(customer, span) && (!seller || (customer.seller ?? "Sin asignar") === seller)
    && (!words || plain(`${customer.name} ${customer.phone} ${customer.code ?? ""} ${customer.text}`).includes(words)));

  return (
    <>
      <div className="staff-heading">
        <div><h1>Clientes esperando respuesta</h1><p className="staff-lead">Escribieron por WhatsApp hace más de 8 horas y nadie les ha contestado.</p></div>
        <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void load(true)}>{busy ? "Buscando…" : "Actualizar"}</button>
      </div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!customers && !errorMessage && <p>Leyendo las conversaciones de WhaTicket…</p>}
      {customers?.length === 0 && <p className="staff-card">✓ Nadie lleva más de 8 horas esperando.</p>}
      {customers && customers.length > 0 && (
        <>
          <section className="staff-card report-filters">
            <div className="order-tabs" role="group" aria-label="Tiempo de espera">
              {(Object.keys(spans) as Span[]).map((name) => <button key={name} type="button" aria-pressed={span === name} onClick={() => setSpan(name)}>{spans[name].label} ({customers.filter((customer) => inSpan(customer, name)).length})</button>)}
            </div>
            <div className="order-filters">
              <label>Buscar<input type="search" placeholder="Nombre, teléfono o código" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
              <label>Atiende<select value={seller} onChange={(event) => setSeller(event.target.value)}><option value="">Todas</option>{sellers.map((name) => <option key={name}>{name}</option>)}</select></label>
            </div>
          </section>
          <section className="staff-card">
            {shown.length === 0 && <p>Ningún cliente coincide.</p>}
            <ul className="waiting-list">
              {shown.map((customer) => (
                <li key={customer.id} className={hoursSince(customer.since) >= 24 ? "is-late" : undefined}>
                  <span className="waiting-time"><strong>{waitText(customer.since)}</strong><small>esperando</small></span>
                  <span className="waiting-who">
                    <strong>{customer.name}</strong>
                    <small>{formatPhone(customer.phone)}{customer.code ? ` · ${customer.code}` : " · Sin registrar"} · {customer.seller ? `Atiende ${customer.seller}` : "Nadie la ha tomado"}</small>
                    <span className="waiting-text">«{customer.text}»{customer.more > 0 && <small> y {customer.more === 1 ? "1 mensaje más" : `${customer.more} mensajes más`}</small>}</span>
                    <small>Desde el {shortDate(customer.since)}</small>
                  </span>
                  <a className="staff-button" href={`https://app.whaticket.com/tickets/${customer.id}`} target="_blank" rel="noreferrer">Responder</a>
                </li>
              ))}
            </ul>
          </section>
          <p><small>Sale de la lista solo cuando alguien le contesta por WhatsApp. Cerrar la conversación sin contestarle no lo quita. Los mensajes automáticos no cuentan como respuesta, y un «ok, gracias» del cliente no cuenta como espera.</small></p>
        </>
      )}
    </>
  );
}
