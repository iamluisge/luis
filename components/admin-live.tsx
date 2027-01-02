"use client";

import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { reportBackground } from "@/lib/background-error";
import { gentleLoop } from "@/lib/gentle-loop";
import { clockTime, plainDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import LiveList, { type ListName } from "@/components/live-list";
import { PersonRow, whole, type Person } from "@/components/live-people";

type Kind = "guest" | "enter" | "register" | "web_cart" | "store_cart" | "confirmed";
type Live = {
  at: string; people: Person[]; online: number; customers: number; visitors_today: number;
  registered_today: number; pending_today: number; /** Falta hasta instalar 20270102130000_unconfirmed_accounts.sql. */ pending?: number; registered_week: number; registered: number;
  making: number; held_web: number; held_store: number; held_total: number; held_today: number;
  confirmed_today: number; confirmed_total: number; staff: string[];
  events: { kind: Kind; at: string; name: string | null; number: number | null; total: number | null }[];
};

const kinds: Record<Kind, { text: string; tone: string }> = {
  guest: { text: "Entró a la página", tone: "gray" },
  enter: { text: "Entró a la página", tone: "cyan" },
  register: { text: "Se registró", tone: "pink" },
  web_cart: { text: "Empezó un apartado en la web", tone: "amber" },
  store_cart: { text: "Apartado hecho en la tienda", tone: "blue" },
  confirmed: { text: "Pedido confirmado", tone: "green" },
};
/** Lo que pasa ahora mismo en la página: quién está, quién se registra y quién aparta. Se actualiza sola cada segundo. */
export default function AdminLive() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<ListName | null>(null);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    const stop = gentleLoop(async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient()!.rpc("live_now");
        if (error) throw error;
        if (active) { setLive(data as Live); setFailed(false); }
        return true;
      } catch (error) {
        reportBackground("No se pudo ver lo que pasa en la página.", error);
        if (active) setFailed(true);
        return false;
      }
    });
    return () => { active = false; stop(); };
  }, [isAdmin]);
  if (!isAdmin) return <p>Esta pantalla es solo para administradores.</p>;

  const guests = live ? live.online - live.customers : 0;
  const totals: { name: ListName; label: string; value: number; tone: string; notes: string[] }[] | null = live && [
    { name: "online", label: "En la página ahora", value: live.online, tone: "green", notes: [`Con cuenta: ${live.customers}`, `Sin entrar a su cuenta: ${guests}`] },
    { name: "making", label: "Apartando ahora", value: live.making, tone: "amber", notes: ["Están en la página con mercancía apartada"] },
    { name: "registered_today", label: "Registrados hoy", value: live.registered_today, tone: "pink", notes: [live.pending_today ? `Sin confirmar el correo: ${live.pending_today}` : "Todos con el correo confirmado"] },
    ...(live.pending === undefined ? [] : [{ name: "unconfirmed" as const, label: "Registro sin terminar", value: live.pending, tone: "red", notes: ["Les falta confirmar el correo o el WhatsApp", "Llevan 5 minutos o más"] }]),
    { name: "registered", label: "Cuentas en total", value: live.registered, tone: "cyan", notes: [`En los últimos 7 días: ${live.registered_week}`] },
    { name: "visitors_today", label: "Visitantes de hoy", value: live.visitors_today, tone: "blue", notes: ["Personas distintas que entraron"] },
    { name: "held", label: "Apartados abiertos", value: live.held_web + live.held_store, tone: "amber", notes: [`De la web: ${live.held_web}`, `De la tienda: ${live.held_store}`, `Suman ${whole(live.held_total)}`] },
    { name: "started_today", label: "Pedidos empezados hoy", value: live.held_today, tone: "pink", notes: ["Web y tienda"] },
    { name: "confirmed_today", label: "Confirmados hoy", value: live.confirmed_today, tone: "green", notes: [`Suman ${whole(live.confirmed_total)}`] },
  ];
  const opened = totals?.find(({ name }) => name === open);

  return (
    <section className="att-board live-board" aria-label="En vivo">
      <header>
        <div>
          <h1>En vivo</h1>
          <p><i aria-hidden="true" /> Se actualiza sola cada segundo.</p>
        </div>
        {live && <time dateTime={live.at}>{clockTime(live.at)}</time>}
      </header>
      {failed && <p className="att-note is-problem" role="alert">No se pudo actualizar. Lo estoy intentando otra vez.</p>}
      {!live && !failed && <p className="att-note">Buscando quién está en la página…</p>}
      {live && totals && (
        <>
          <ul className="live-totals">
            {totals.map(({ name, label, value, tone, notes }) => (
              <li key={name}>
                <button type="button" data-tone={tone} aria-haspopup="dialog" onClick={() => setOpen(name)}>
                  <span>{label}</span>
                  <strong>{value.toLocaleString("en-US")}</strong>
                  <span className="live-notes">{notes.map((note) => <small key={note}>{note}</small>)}</span>
                  <em>Ver quiénes<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m9 6 6 6-6 6" /></svg></em>
                </button>
              </li>
            ))}
          </ul>
          {opened && <LiveList key={opened.name} name={opened.name} title={opened.label} tone={opened.tone} people={live.people} online={live.online} now={live.at} onClose={() => setOpen(null)} />}
          <div className="live-columns">
            <section>
              <h2>Quién está ahora</h2>
              {live.people.length === 0 && <p className="att-note">Ahora mismo no hay nadie en la página.</p>}
              <ul className="live-list">
                {live.people.map((person) => <PersonRow key={person.id} person={person} now={live.at} />)}
              </ul>
              {live.online > live.people.length && <p className="att-note">{`Y ${live.online - live.people.length} más.`}</p>}
              <h2>Personal conectado</h2>
              <p className="live-staff" translate="no">{live.staff.map((name) => <span key={name}>{name}</span>)}</p>
              {live.staff.length === 0 && <p className="att-note">Nadie del personal está conectado.</p>}
            </section>
            <section>
              <h2>Lo último que pasó</h2>
              <ol className="live-events">
                {live.events.map((event) => (
                  <li key={`${event.kind}${event.at}${event.number ?? event.name}`} data-tone={kinds[event.kind].tone}>
                    <i aria-hidden="true" />
                    <div>
                      <strong>{kinds[event.kind].text}</strong>
                      {event.name ? <span translate="no">{event.name}</span> : event.kind === "guest" && <span>Visitante sin cuenta</span>}
                      {event.total !== null && <span>{whole(event.total)}</span>}
                    </div>
                    <time dateTime={event.at}>{plainDate(event.at) === plainDate(live.at) ? clockTime(event.at) : plainDate(event.at)}</time>
                  </li>
                ))}
              </ol>
            </section>
          </div>
        </>
      )}
    </section>
  );
}
