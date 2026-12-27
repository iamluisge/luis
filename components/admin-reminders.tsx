"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import InactiveCustomers from "@/components/inactive-customers";
import { daysText } from "@/lib/calendar";
import { formatPhone } from "@/lib/dominican-republic";
import { daysSince, money, reservedDays, shortDate } from "@/lib/orders";
import { loadReminders, type Reminders } from "@/lib/load-reminders";
import { dueDate, dueText, greet, replyNames, routeText, type DueOrder, type ReminderKind, type RouteReply, type RouteToday } from "@/lib/reminders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Row = { id: string; customerId: string; number: number; name: string; firstName: string; phone: string | null; units: number; total: number; detail: string; late: boolean; contacted: string; text: string; reply?: RouteReply | null; replyNote?: string | null };

// Primero los que dijeron que sí o quieren algo más; al final, los que dijeron que no.
const replyOrder = (reply: RouteReply | null) => reply === null ? 1 : reply === "no" ? 2 : 0;

function ContactList({ title, lead, kind, rows, onSent }: { title: string; lead: string; kind: ReminderKind; rows: Row[]; onSent: (notice: string) => void }) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // Vienen elegidos los que todavía no se han avisado.
  const chosen = rows.filter((row) => row.phone && (row.contacted ? skipped.has(row.id) : !skipped.has(row.id)));

  async function mark(ids: string[]) {
    const { error } = await getSupabaseBrowserClient()!.rpc("mark_contacted", { p_orders: ids, p_kind: kind });
    if (error) {
      console.error("No se pudo anotar el aviso.", error);
      return setErrorMessage("No se pudo anotar el aviso. Inténtalo otra vez.");
    }
    onSent("");
  }

  async function sendAll() {
    setBusy(true);
    setErrorMessage("");
    try {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/customer-reminders", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ kind, orders: chosen.map((row) => row.id) }),
      });
      const result = await response.json() as { sent?: number; error?: string };
      if (!response.ok) throw new Error(result.error);
      setSkipped(new Set());
      onSent(`${result.sent === 1 ? "Se envió 1 mensaje" : `Se enviaron ${result.sent} mensajes`} por WhatsApp.`);
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudieron enviar los mensajes. Inténtalo otra vez.");
    }
    setBusy(false);
    setAsking(false);
  }

  return (
    <section className="staff-card">
      <h2>{title}</h2>
      <p>{lead}</p>
      {rows.length > 0 && (
        <div className="order-selection">
          {asking
            ? <><strong>¿Enviar WhatsApp a {chosen.length} {chosen.length === 1 ? "cliente" : "clientes"}?</strong><button className="staff-button" type="button" disabled={busy} onClick={() => void sendAll()}>{busy ? "Enviando…" : "Sí, enviar"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setAsking(false)}>No</button></>
            : <><strong>{chosen.length} {chosen.length === 1 ? "elegido" : "elegidos"}</strong><button className="staff-button" type="button" disabled={chosen.length === 0} onClick={() => setAsking(true)}>Avisar a los elegidos por WhatsApp</button></>}
        </div>
      )}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <ul className="contact-list">
        {rows.map((row) => (
          <li key={row.id} className={row.contacted ? "is-done" : undefined}>
            <input type="checkbox" aria-label={`Elegir a ${row.name}`} disabled={!row.phone} checked={chosen.includes(row)} onChange={() => setSkipped((current) => { const next = new Set(current); if (!next.delete(row.id)) next.add(row.id); return next; })} />
            <span><strong>{row.name}</strong><small>{row.phone ? formatPhone(row.phone) : "Sin teléfono"} · Apartado N.º {row.number}</small></span>
            <span><strong className={row.late ? "order-due" : undefined}>{row.detail}</strong><small>{row.units} art. · {money(row.total)}</small>{row.reply && <span className={`staff-pill${row.reply === "no" ? " is-out" : " is-done"}`}>{replyNames[row.reply]}</span>}{row.replyNote && <small>«{row.replyNote}»</small>}</span>
            <span className="order-actions">
              {row.contacted ? <span className="staff-pill is-done">✓ {row.contacted}</span> : <button className="staff-button is-light" type="button" onClick={() => void mark([row.id])}>Ya le avisé</button>}
              {row.phone && <a className="staff-button is-light" href={`https://wa.me/1${row.phone}?text=${encodeURIComponent(greet(row.firstName, row.text))}`} target="_blank" rel="noreferrer" onClick={() => void mark([row.id])}>WhatsApp</a>}
              <Link className="staff-button" href={`/admin/pedidos/nuevo?cliente=${row.customerId}`}>Abrir</Link>
            </span>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function AdminReminders() {
  const staff = useStaff();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const [lists, setLists] = useState<Reminders | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  const load = useCallback(() => loadReminders().then((next) => { setLists(next); setFailed(false); }, (error) => {
    console.error("No se pudieron cargar los clientes por avisar.", error);
    setFailed(true);
  }), []);
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);
  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  const sent = (text: string) => { setNotice(text); void load(); };
  const common = (order: DueOrder | RouteToday["customers"][number]) => ({ id: order.order_id, customerId: order.customer_id, number: order.number, name: order.name, firstName: order.first_name, phone: order.phone, units: order.units, total: Number(order.total) });
  return (
    <>
      <div className="staff-heading"><h1>Clientes por avisar</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {failed && <p className="staff-card staff-error" role="alert">No se pudieron cargar los clientes. Recarga la página.</p>}
      {staff.role === "admin" && <InactiveCustomers />}
      {!lists && !failed && <p>Cargando…</p>}
      {lists && (
        <>
          {lists.due.length === 0
            ? <section className="staff-card"><h2>Apartados por vencer</h2><p>No hay apartados por vencer.</p></section>
            : <ContactList title={`Apartados por vencer (${lists.due.length})`} lead={`Llevan 7 días o más. A los ${reservedDays} días se eliminan solos.`} kind="due" onSent={sent} rows={lists.due.map((order) => ({
              ...common(order), detail: `Vence el ${dueDate(order.created_at)}`, late: daysSince(order.created_at) >= reservedDays - 1,
              contacted: order.contacted_at ? `Avisado el ${shortDate(order.contacted_at)}` : "", text: dueText(order),
            }))} />}
          {lists.routes.length === 0 && <section className="staff-card"><h2>Rutas de hoy</h2><p>Hoy no se confirma ninguna ruta.</p></section>}
          {lists.routes.map((route) => (
            <ContactList key={route.id} title={`Hoy se confirma ${route.name}`} lead={route.customers.length > 0 ? "Estos clientes tienen un apartado sin finalizar en esta ruta. Los que ya respondieron salen primero: ábrelos para validar y finalizar su pedido." : "Ningún cliente tuyo tiene un apartado abierto en esta ruta."} kind="route" onSent={sent} rows={[...route.customers].sort((first, second) => replyOrder(first.reply) - replyOrder(second.reply)).map((order) => ({
              ...common(order), detail: order.delivery_days.length ? `Entrega: ${daysText(order.delivery_days)}` : "Sin día de entrega", late: false,
              contacted: order.reply ? "Respondió" : order.contacted ? "Avisado hoy" : "", text: routeText(order), reply: order.reply, replyNote: order.reply_note,
            }))} />
          ))}
        </>
      )}
    </>
  );
}
