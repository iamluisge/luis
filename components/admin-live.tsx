"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { reportBackground } from "@/lib/background-error";
import { clockTime, plainDate, pesos } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { StorePart } from "@/lib/use-store-here";

type Person = { id: string; name: string | null; customer: string | null; code: string | null; doing: StorePart; device: "phone" | "computer" | "app"; since: string; units: number | null; total: number | null };
type Kind = "guest" | "enter" | "register" | "web_cart" | "store_cart" | "confirmed";
type Live = {
  at: string; people: Person[]; online: number; customers: number; visitors_today: number;
  registered_today: number; pending_today: number; registered_week: number; registered: number;
  making: number; held_web: number; held_store: number; held_total: number; held_today: number;
  confirmed_today: number; confirmed_total: number; staff: string[];
  events: { kind: Kind; at: string; name: string | null; number: number | null; total: number | null }[];
};

const parts: Record<StorePart, string> = {
  home: "En el inicio", shop: "Viendo mercancía", search: "Buscando un artículo", product: "Viendo un producto",
  favorites: "En sus favoritos", cart: "En su carrito", account: "En su cuenta", register: "Entrando o registrándose",
};
const devices = { phone: "Teléfono", computer: "Computadora", app: "Aplicación" };
const kinds: Record<Kind, { text: string; tone: string }> = {
  guest: { text: "Entró a la página", tone: "gray" },
  enter: { text: "Entró a la página", tone: "cyan" },
  register: { text: "Se registró", tone: "pink" },
  web_cart: { text: "Empezó un apartado en la web", tone: "amber" },
  store_cart: { text: "Apartado hecho en la tienda", tone: "blue" },
  confirmed: { text: "Pedido confirmado", tone: "green" },
};
const initials = (name: string) => name.split(/\s+/).map((word) => word.match(/\p{L}/u)?.[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?";
const whole = (amount: number) => pesos(Number(amount), 0);
function spent(since: string, now: string) {
  const minutes = Math.floor((Date.parse(now) - Date.parse(since)) / 60_000);
  return minutes < 1 ? "Acaba de entrar" : minutes < 60 ? `Hace ${minutes} min` : `Hace ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Lo que pasa ahora mismo en la página: quién está, quién se registra y quién aparta. Se actualiza sola cada 5 segundos. */
export default function AdminLive() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [live, setLive] = useState<Live | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    let busy = false;
    async function look() {
      if (document.hidden || busy) return;
      busy = true;
      try {
        const { data, error } = await getSupabaseBrowserClient()!.rpc("live_now");
        if (error) throw error;
        if (active) { setLive(data as Live); setFailed(false); }
      } catch (error) {
        reportBackground("No se pudo ver lo que pasa en la página.", error);
        if (active) setFailed(true);
      }
      busy = false;
    }
    void look();
    const timer = window.setInterval(() => void look(), 5000);
    const returned = () => void look();
    document.addEventListener("visibilitychange", returned);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", returned); };
  }, [isAdmin]);
  if (!isAdmin) return <p>Esta pantalla es solo para administradores.</p>;

  const guests = live ? live.online - live.customers : 0;
  const totals = live && [
    { label: "En la página ahora", value: live.online, tone: "green", notes: [`Con cuenta: ${live.customers}`, `Sin entrar a su cuenta: ${guests}`] },
    { label: "Apartando ahora", value: live.making, tone: "amber", notes: ["Están en la página con mercancía apartada"] },
    { label: "Registrados hoy", value: live.registered_today, tone: "pink", notes: [live.pending_today ? `Sin confirmar el correo: ${live.pending_today}` : "Todos con el correo confirmado"] },
    { label: "Cuentas en total", value: live.registered, tone: "cyan", notes: [`En los últimos 7 días: ${live.registered_week}`] },
    { label: "Visitantes de hoy", value: live.visitors_today, tone: "blue", notes: ["Personas distintas que entraron"] },
    { label: "Apartados abiertos", value: live.held_web + live.held_store, tone: "amber", notes: [`De la web: ${live.held_web}`, `De la tienda: ${live.held_store}`, `Suman ${whole(live.held_total)}`] },
    { label: "Pedidos empezados hoy", value: live.held_today, tone: "pink", notes: ["Web y tienda"] },
    { label: "Confirmados hoy", value: live.confirmed_today, tone: "green", notes: [`Suman ${whole(live.confirmed_total)}`] },
  ];

  return (
    <section className="att-board live-board" aria-label="En vivo">
      <header>
        <div>
          <h1>En vivo</h1>
          <p><i aria-hidden="true" /> Se actualiza sola cada 5 segundos.</p>
        </div>
        {live && <time dateTime={live.at}>{clockTime(live.at)}</time>}
      </header>
      {failed && <p className="att-note is-problem" role="alert">No se pudo actualizar. Lo intento otra vez en 5 segundos.</p>}
      {!live && !failed && <p className="att-note">Buscando quién está en la página…</p>}
      {live && totals && (
        <>
          <ul className="live-totals">
            {totals.map(({ label, value, tone, notes }) => (
              <li key={label} data-tone={tone}>
                <span>{label}</span>
                <strong>{value.toLocaleString("en-US")}</strong>
                <div>{notes.map((note) => <small key={note}>{note}</small>)}</div>
              </li>
            ))}
          </ul>
          <div className="live-columns">
            <section>
              <h2>Quién está ahora</h2>
              {live.people.length === 0 && <p className="att-note">Ahora mismo no hay nadie en la página.</p>}
              <ul className="live-list">
                {live.people.map((person) => (
                  <li key={person.id} data-tone={Number(person.units) > 0 ? "amber" : person.name ? "green" : "gray"}>
                    <i className="att-face" aria-hidden="true">{person.name ? initials(person.name) : "?"}</i>
                    <div>
                      {person.name
                        ? <strong translate="no">{person.customer ? <Link href={`/admin/clientes?completar=${person.customer}`}>{person.name}</Link> : person.name}{person.code && <em>{person.code}</em>}</strong>
                        : <strong>Visitante sin cuenta</strong>}
                      <span>{parts[person.doing]}</span>
                      {Number(person.units) > 0 && <b>{`Tiene apartado: ${person.units} ${person.units === 1 ? "unidad" : "unidades"} · ${whole(person.total ?? 0)}`}</b>}
                    </div>
                    <p><span>{spent(person.since, live.at)}</span><span>{devices[person.device]}</span></p>
                  </li>
                ))}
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
