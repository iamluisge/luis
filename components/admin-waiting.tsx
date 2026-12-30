"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { reportBackground } from "@/lib/background-error";
import { loadWaiting } from "@/lib/staff-news";
import type { WaitingCustomer } from "@/lib/waiting";

const spans = { all: { label: "Todos", tone: "blue", from: 0, to: Infinity }, day: { label: "Menos de 1 día", tone: "green", from: 0, to: 24 }, days: { label: "De 1 a 3 días", tone: "amber", from: 24, to: 72 }, long: { label: "Más de 3 días", tone: "red", from: 72, to: Infinity } } as const;
type Span = keyof typeof spans;
const hoursSince = (date: string) => (Date.now() - Date.parse(date)) / 3_600_000;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const toneOf = (date: string) => spans[hoursSince(date) < 24 ? "day" : hoursSince(date) < 72 ? "days" : "long"].tone;
/** Las iniciales. Quien no tiene nombre guardado sale con su número, y ahí van los dos últimos. */
const initials = (name: string) => {
  const letters = name.split(/\s+/).map((word) => word.match(/\p{L}/u)?.[0]).filter(Boolean).slice(0, 2).join("");
  return letters.toUpperCase() || name.replace(/\D/g, "").slice(-2) || "?";
};
const nameOf = ({ name, phone }: WaitingCustomer) => /^[\d\s+()-]+$/.test(name) ? formatPhone(phone) : name;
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

  const clear = () => { setSpan("all"); setSeller(""); setSearch(""); };
  const oldest = (customers ?? []).reduce<string | null>((first, { since }) => !first || since < first ? since : first, null);

  return (
    <section className="att-board wait-board" aria-label="Clientes esperando respuesta">
      <header>
        <div>
          <h1>Clientes esperando respuesta</h1>
          <p><i aria-hidden="true" /> Escribieron por WhatsApp hace más de 8 horas y nadie les ha contestado.</p>
        </div>
        {oldest && <p className="wait-oldest"><span>El que más espera</span><strong>{waitText(oldest)}</strong></p>}
        <button type="button" disabled={busy} onClick={() => void load(true)}><svg viewBox="0 0 24 24" aria-hidden="true" className={busy ? "is-turning" : undefined}><path d="M20 11a8 8 0 1 0-2.3 6.7M20 4v7h-7" /></svg>{busy ? "Buscando…" : "Actualizar"}</button>
      </header>
      {errorMessage && <p className="att-note is-problem" role="alert">{errorMessage}</p>}
      {!customers && !errorMessage && <p className="att-note">Leyendo las conversaciones de WhaTicket…</p>}
      {customers?.length === 0 && <p className="att-note">✓ Nadie lleva más de 8 horas esperando.</p>}
      {customers && customers.length > 0 && (
        <>
          <ul className="att-totals" aria-label="Tiempo de espera">
            {(Object.keys(spans) as Span[]).map((name) => {
              const count = customers.filter((customer) => inSpan(customer, name)).length;
              return <li key={name}><button type="button" data-tone={spans[name].tone} className={count ? undefined : "is-zero"} aria-pressed={span === name} onClick={() => setSpan(name)}><strong>{count}</strong><span>{spans[name].label}</span></button></li>;
            })}
          </ul>
          <div className="wait-filters">
            <label>Buscar<input type="search" placeholder="Nombre, teléfono o código" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <label>Atiende<select value={seller} onChange={(event) => setSeller(event.target.value)}><option value="">Todas</option>{sellers.map((name) => <option key={name}>{name}</option>)}</select></label>
          </div>
          {(span !== "all" || seller || words) && <div className="att-report" data-tone={spans[span].tone} role="status"><h3>{spans[span].label}{seller && ` · ${seller}`}</h3><span>{shown.length === 1 ? "1 cliente" : `${shown.length} clientes`}</span><button type="button" onClick={clear}>Ver a todos</button></div>}
          {shown.length === 0 && <p className="att-note">Ningún cliente coincide.</p>}
          <div className="att-people">
            {shown.map((customer) => (
              <article key={customer.id} data-tone={toneOf(customer.since)}>
                <header>
                  <span className="att-face" aria-hidden="true">{initials(customer.name)}</span>
                  <h2>{nameOf(customer)}{nameOf(customer) !== formatPhone(customer.phone) && <small>{formatPhone(customer.phone)}</small>}</h2>
                  <p className="wait-time"><strong>{waitText(customer.since)}</strong><small>esperando</small></p>
                </header>
                <blockquote><p>{customer.text}</p><small>{shortDate(customer.since)}{customer.more > 0 && ` · y ${customer.more === 1 ? "1 mensaje más" : `${customer.more} mensajes más`}`}</small></blockquote>
                <footer>
                  <span className={customer.code ? undefined : "is-missing"}>{customer.code ?? "Sin registrar"}</span>
                  <span className={customer.seller ? undefined : "is-missing"}>{customer.seller ? `Atiende ${customer.seller}` : "Nadie la ha tomado"}</span>
                  <a className="pay-whatsapp" href={`https://app.whaticket.com/tickets/${customer.id}`} target="_blank" rel="noreferrer">Responder</a>
                </footer>
              </article>
            ))}
          </div>
          <p className="att-note">Sale de la lista solo cuando alguien le contesta por WhatsApp. Cerrar la conversación sin contestarle no lo quita. Los mensajes automáticos no cuentan como respuesta, y un «ok, gracias» del cliente no cuenta como espera.</p>
        </>
      )}
    </section>
  );
}
