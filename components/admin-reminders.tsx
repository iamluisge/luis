"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import NoticeCard from "@/components/notice-card";
import InactiveCustomers from "@/components/inactive-customers";
import { useLive } from "@/components/use-live";
import WinBack from "@/components/win-back";
import { reportBackground } from "@/lib/background-error";
import { daysText } from "@/lib/calendar";
import { formatPhone } from "@/lib/dominican-republic";
import { clockTime, daysSince, money, reservedDays, shortDate } from "@/lib/orders";
import { loadReminders, type Reminders } from "@/lib/load-reminders";
import { dueDate, replyNames, type DueOrder, type ReminderKind, type RouteReply, type RouteToday } from "@/lib/reminders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Row = { id: string; customerId: string; number: number; name: string; phone: string | null; units: number; total: number; detail: string; late: boolean; contacted: string; reply?: RouteReply | null; replyNote?: string | null };

// Primero los que dijeron que sí o quieren algo más; al final, los que dijeron que no.
const replyOrder = (reply: RouteReply | null) => reply === null ? 1 : reply === "no" ? 2 : 0;

/** Cómo va cada mensaje en la fila de WhatsApp. "ahead": los que faltan por salir en total. */
type Queue = { ahead: number; lines: { kind: ReminderKind | "inactive"; order_id: string; status: "waiting" | "sending" | "sent" | "failed"; done_at: string | null }[] };
/** El primero sale enseguida; cada cliente siguiente, 2 minutos después. */
const everyMinutes = 2;
const minutesFor = (messages: number) => Math.max(0, messages - 1) * everyMinutes;

function ContactList({ title, lead, kind, rows, queue, onSent }: { title: string; lead: string; kind: ReminderKind; rows: Row[]; queue: Queue; onSent: (notice: string) => void }) {
  const [skipped, setSkipped] = useState<Set<string>>(new Set());
  const [asking, setAsking] = useState(false);
  const lineOf = (id: string) => queue.lines.find((line) => line.kind === kind && line.order_id === id);
  const inLine = (id: string) => ["waiting", "sending"].includes(lineOf(id)?.status ?? "");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  // Vienen elegidos los que todavía no se han avisado.
  const available = rows.filter((row) => row.phone && !inLine(row.id));
  const chosen = available.filter((row) => row.contacted ? skipped.has(row.id) : !skipped.has(row.id));
  const waiting = rows.filter((row) => inLine(row.id)).length;
  const allChosen = available.length > 0 && chosen.length === available.length;
  const chooseAll = () => setSkipped(new Set(available.filter((row) => Boolean(row.contacted) !== allChosen).map((row) => row.id)));

  async function mark(ids: string[]) {
    const { error } = await getSupabaseBrowserClient()!.rpc("mark_contacted", { p_orders: ids, p_kind: kind });
    if (error) {
      console.error("No se pudo anotar el aviso.", error);
      return setErrorMessage("No se pudo anotar el aviso. Inténtalo otra vez.");
    }
    onSent("");
  }

  async function stop() {
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("stop_whatsapp_queue", { p_kind: kind });
    if (error) {
      console.error("No se pudo detener el envío.", error);
      return setErrorMessage("No se pudo detener. Inténtalo otra vez.");
    }
    onSent("Se detuvo el envío. Los que ya salieron no se pueden devolver.");
  }

  async function send(ids: string[]) {
    setBusy(true);
    setErrorMessage("");
    try {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/customer-reminders", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ kind, orders: ids }),
      });
      const result = await response.json() as { queued?: number; error?: string };
      if (!response.ok) throw new Error(result.error);
      setSkipped(new Set());
      const minutes = minutesFor(ids.length + queue.ahead);
      onSent(ids.length === 1 ? "El mensaje va saliendo por WhatsApp." : `${result.queued} mensajes en fila. Sale uno cada ${everyMinutes} minutos, a un cliente distinto: terminan en unos ${minutes} minutos. Puedes cerrar esta página.`);
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudieron enviar los mensajes. Inténtalo otra vez.");
    }
    setBusy(false);
    setAsking(false);
  }

  return (
    <NoticeCard icon={kind === "due" ? "clock" : "route"} title={title} lead={lead} count={rows.length}>{rows.length > 0 && <>
      {(
        <div className="order-selection">
          {asking
            ? <><strong>¿Enviar WhatsApp a {chosen.length} {chosen.length === 1 ? "cliente" : "clientes"}?{chosen.length > 1 && <small>Sale uno cada {everyMinutes} minutos, a un cliente distinto: unos {minutesFor(chosen.length + queue.ahead)} minutos en total.</small>}</strong><button className="staff-button" type="button" disabled={busy} onClick={() => void send(chosen.map((row) => row.id))}>{busy ? "Enviando…" : "Sí, enviar"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setAsking(false)}>No</button></>
            : <><label className="select-all"><input type="checkbox" checked={allChosen} disabled={available.length === 0} onChange={chooseAll} /> Elegir todos</label><strong>{chosen.length} {chosen.length === 1 ? "elegido" : "elegidos"}</strong><button className="staff-button" type="button" disabled={chosen.length === 0} onClick={() => setAsking(true)}>Avisar a los elegidos por WhatsApp</button></>}
        </div>
      )}
      {waiting > 0 && <p className="queue-progress" role="status"><span>{waiting === 1 ? "Falta 1 mensaje" : `Faltan ${waiting} mensajes`} por salir. Sale uno cada {everyMinutes} minutos.</span><button className="staff-button is-light" type="button" onClick={() => void stop()}>Detener</button></p>}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <ul className="contact-list">
        {rows.map((row) => (
          <li key={row.id} className={row.contacted ? "is-done" : undefined}>
            <input type="checkbox" aria-label={`Elegir a ${row.name}`} disabled={!row.phone || inLine(row.id)} checked={chosen.includes(row)} onChange={() => setSkipped((current) => { const next = new Set(current); if (!next.delete(row.id)) next.add(row.id); return next; })} />
            <span><strong>{row.name}</strong><small>{row.phone ? formatPhone(row.phone) : "Sin teléfono"} · Apartado N.º {row.number}</small></span>
            <span><strong className={row.late ? "order-due" : undefined}>{row.detail}</strong><small>{row.units} art. · {money(row.total)}</small>{row.reply && <span className={`staff-pill${row.reply === "no" ? " is-out" : " is-done"}`}>{replyNames[row.reply]}</span>}{row.replyNote && <small>«{row.replyNote}»</small>}</span>
            <span className="order-actions">
              {inLine(row.id) ? <span className="staff-pill">En fila…</span> : lineOf(row.id)?.status === "failed" && !row.contacted ? <span className="staff-pill is-out">No salió</span> : row.contacted ? <span className="staff-pill is-done">✓ {lineOf(row.id)?.status === "sent" && !row.reply ? `Enviado ${clockTime(lineOf(row.id)!.done_at!)}` : row.contacted}</span> : <button className="staff-button is-light" type="button" onClick={() => void mark([row.id])}>Ya le avisé</button>}
              {row.phone && !inLine(row.id) && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void send([row.id])}>{row.contacted ? "Enviar otra vez" : "Enviar WhatsApp"}</button>}
              <Link className="staff-button" href={`/admin/pedidos/nuevo?cliente=${row.customerId}`}>Abrir</Link>
            </span>
          </li>
        ))}
      </ul>
    </>}</NoticeCard>
  );
}

export default function AdminReminders() {
  const staff = useStaff();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const [lists, setLists] = useState<Reminders | null>(null);
  const [notice, setNotice] = useState("");
  const [failed, setFailed] = useState(false);

  const [queue, setQueue] = useState<Queue>({ ahead: 0, lines: [] });

  const load = useCallback(async () => {
    const [lists] = await Promise.all([
      loadReminders().catch((error: unknown) => { reportBackground("No se pudieron cargar los clientes por avisar.", error); return null; }),
      getSupabaseBrowserClient()!.rpc("whatsapp_queue_state").then(({ data, error }) => {
        if (error) console.warn("No se pudo ver cómo va el envío por WhatsApp.", error);
        else setQueue(data as Queue);
      }),
    ]);
    if (lists) setLists(lists);
    setFailed(!lists);
  }, []);
  // Mientras haya mensajes por salir, la pantalla se pone al día sola.
  const moving = queue.lines.some(({ status }) => status === "waiting" || status === "sending");
  const loadRef = useRef(load);
  useEffect(() => {
    if (!moving) return;
    const timer = window.setInterval(() => void loadRef.current(), 8000);
    return () => window.clearInterval(timer);
  }, [moving]);
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);
  useLive(["orders", "messages"], load, { on: canUse, gap: 10 });
  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  const sent = (text: string) => { setNotice(text); void load(); window.setTimeout(() => void load(), 4000); };
  const common = (order: DueOrder | RouteToday["customers"][number]) => ({ id: order.order_id, customerId: order.customer_id, number: order.number, name: order.name, phone: order.phone, units: order.units, total: Number(order.total) });
  return (
    <>
      <div className="staff-heading"><h1>Clientes por avisar</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {failed && <p className="staff-card staff-error" role="alert">No se pudieron cargar los clientes. Recarga la página.</p>}
      <div className="notice-cards">
      {staff.isOwner && <WinBack />}
      {staff.role === "admin" && <InactiveCustomers />}
      {!lists && !failed && <p>Cargando…</p>}
      {lists && (
        <>
          {lists.due.length === 0
            ? <NoticeCard icon="clock" title="Apartados por vencer" lead="No hay apartados por vencer." count={0} />
            : <ContactList title="Apartados por vencer" lead={`Llevan 7 días o más. A los ${reservedDays} días se eliminan solos.`} kind="due" queue={queue} onSent={sent} rows={lists.due.map((order) => ({
              ...common(order), detail: `Vence el ${dueDate(order.created_at)}`, late: daysSince(order.created_at) >= reservedDays - 1,
              contacted: order.contacted_at ? `Avisado el ${shortDate(order.contacted_at)}` : "",
            }))} />}
          {lists.routes.length === 0 && <NoticeCard icon="route" title="Rutas de hoy" lead="Hoy no se confirma ninguna ruta." count={0} />}
          {lists.routes.map((route) => (
            <ContactList key={route.id} title={`Hoy se confirma ${route.name}`} lead={route.customers.length > 0 ? "Estos clientes tienen un apartado sin finalizar en esta ruta. Los que ya respondieron salen primero: ábrelos para validar y finalizar su pedido." : "Ningún cliente tuyo tiene un apartado abierto en esta ruta."} kind="route" queue={queue} onSent={sent} rows={[...route.customers].sort((first, second) => replyOrder(first.reply) - replyOrder(second.reply)).map((order) => ({
              ...common(order), detail: order.delivery_days.length ? `Entrega: ${daysText(order.delivery_days)}` : "Sin día de entrega", late: false,
              contacted: order.reply ? "Respondió" : order.contacted ? "Avisado hoy" : "", reply: order.reply, replyNote: order.reply_note,
            }))} />
          ))}
        </>
      )}
      </div>
    </>
  );
}
