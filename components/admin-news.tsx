"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, type CSSProperties } from "react";
import { useStaff } from "@/components/admin-shell";
import NewsCenter from "@/components/news-center";
import NewsIcon from "@/components/news-icon";
import { isCreditAlert, lookOf, messageKind, messageKinds, seenColor } from "@/lib/news-looks";
import ItemPhoto from "@/components/item-photo";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { staffRoleNames, type StaffRole } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Message = {
  id: string;
  recipient_id: string;
  recipient_name: string;
  body: string | null;
  sender_name: string | null;
  created_at: string;
  done_at: string | null;
  variant_id: string | null;
  inventory_variants: { color: string; design: string; size: string; stock: number; inventory_products: { name: string } } | null;
  customers: { id: string; code: string; first_name: string; last_name: string | null; phone: string | null } | null;
};
const columns = "id, recipient_id, recipient_name, body, sender_name, created_at, done_at, variant_id, inventory_variants(color, design, size, stock, inventory_products(name)), customers(id, code, first_name, last_name, phone)";

export default function AdminNews() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [messages, setMessages] = useState<Message[] | null>(null);
  const [done, setDone] = useState(false);
  const [employees, setEmployees] = useState<{ id: string; full_name: string; role: StaffRole }[]>([]);
  const [form, setForm] = useState<{ recipients: string[]; body: string }>({ recipients: [], body: "" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const query = supabase.from("staff_messages").select(columns);
    const { data, error } = await (done ? query.not("done_at", "is", null) : query.is("done_at", null))
      .order("created_at", { ascending: false }).limit(100).returns<Message[]>();
    if (error) {
      console.error("No se pudieron cargar las novedades.", error);
      setErrorMessage("No se pudieron cargar las novedades. Recarga la página.");
    } else setMessages(done ? data : data.filter(({ body }) => !isCreditAlert(body)));
  }, [done, supabase]);

  useEffect(() => {
    void load();
    window.addEventListener("winkel-news", load);
    return () => window.removeEventListener("winkel-news", load);
  }, [load]);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name, role").neq("role", "customer").neq("id", staff.id).order("full_name").returns<typeof employees>().then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar los empleados.", error);
      setEmployees(data ?? []);
    });
  }, [isAdmin, staff.id, supabase]);

  async function complete(message: Message) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("complete_staff_message", { p_message: message.id });
    setBusy(false);
    if (error) {
      console.error("No se pudo marcar la novedad.", error);
      setErrorMessage("No se pudo marcar como realizada. Inténtalo otra vez.");
      return;
    }
    // La página escucha el mismo aviso y se recarga.
    window.dispatchEvent(new Event("winkel-news"));
  }

  const everyone = employees.length > 0 && form.recipients.length === employees.length;
  const namesOf = (people: typeof employees) => new Intl.ListFormat("es").format(people.map((employee) => employee.full_name));

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!supabase || form.recipients.length === 0) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const chosen = employees.filter(({ id }) => form.recipients.includes(id));
    const failed = (await Promise.all(chosen.map(async (employee) => {
      const { error } = await supabase.rpc("send_staff_message", { p_recipient: employee.id, p_body: form.body });
      if (error) console.error("No se pudo enviar el mensaje.", error);
      return error ? employee : null;
    }))).filter((employee) => employee !== null);
    setBusy(false);
    if (chosen.length > failed.length) setNotice(`Mensaje enviado a ${failed.length === 0 && everyone ? "todo el equipo" : namesOf(chosen.filter((employee) => !failed.includes(employee)))}.`);
    if (failed.length > 0) setErrorMessage(`No le llegó a ${namesOf(failed)}. Pulsa Enviar para intentarlo otra vez solo con esas personas.`);
    setForm(failed.length > 0 ? { ...form, recipients: failed.map(({ id }) => id) } : { recipients: [], body: "" });
    await load();
  }

  function content({ body, sender_name: sender, variant_id: variantId, inventory_variants: variant, customers: customer }: Message) {
    if (body) return <span><strong>{sender ?? "Administración"}</strong><br /><span className="news-body">{body}</span></span>;
    if (!variant || !variantId || !customer) return <span>Este aviso ya no tiene datos.</span>;
    const name = [variant.inventory_products.name, variant.color, variant.design, variant.size].filter(Boolean).join(" · ");
    return (
      <span>
        <strong>Volvió a estar disponible</strong><br />
        <ItemPhoto variantId={variantId} name={name}>{name}</ItemPhoto> <span className={`staff-pill${variant.stock === 0 ? " is-out" : ""}`}>{variant.stock === 0 ? "Se volvió a reservar o agotar" : `${variant.stock} ${variant.stock === 1 ? "disponible" : "disponibles"}`}</span><br />
        Lo quería {[customer.first_name, customer.last_name].filter(Boolean).join(" ")} · {customer.code}{customer.phone && <> · <a href={`tel:+1${customer.phone}`}>{formatPhone(customer.phone)}</a></>}
      </span>
    );
  }

  return (
    <>
      <div className="staff-heading"><h1>Novedades</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <NewsCenter />
      <h2 className="news-title">Mensajes, tareas y artículos que volvieron</h2>
      <div className="order-tabs" role="group" aria-label="Mensajes">
        <button type="button" aria-pressed={!done} onClick={() => { setMessages(null); setDone(false); }}>Pendientes</button>
        <button type="button" aria-pressed={done} onClick={() => { setMessages(null); setDone(true); }}>Realizados</button>
      </div>
      <section className="staff-card">
        {!messages && !errorMessage && <p>Cargando…</p>}
        {messages?.length === 0 && <p>{done ? "Todavía no hay mensajes realizados." : "No tienes mensajes pendientes."}</p>}
        <ul className="staff-list">
          {messages?.map((message) => (
            <li key={message.id} className={`news-message${message.done_at ? " is-done" : ""}`} style={{ "--look": message.done_at ? seenColor : lookOf(messageKind(message.body)).color } as CSSProperties}>
              <NewsIcon kind={messageKind(message.body)} seen={message.done_at !== null} />
              <span className="news-text"><em className="news-kind">{messageKinds[messageKind(message.body)]}</em>{content(message)}<small>{shortDate(message.created_at)}{message.recipient_id !== staff.id && ` · Para ${message.recipient_name}`}{message.done_at && ` · Realizada ${shortDate(message.done_at)}`}</small></span>
              {!message.done_at && (
                <span className="staff-row-buttons">
                  {message.customers && message.inventory_variants && message.inventory_variants.stock > 0 && (isAdmin || staff.role === "seller") && <Link className="staff-button" href={`/admin/pedidos/nuevo?cliente=${message.customers.id}`}>Hacer apartado</Link>}
                  <button type="button" disabled={busy} onClick={() => void complete(message)}>Marcar como realizada</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>
      {isAdmin && (
        <section className="staff-card">
          <h2>Enviar un mensaje o tarea</h2>
          <form className="news-form" onSubmit={send}>
            <div className="expense-chips" role="group" aria-label="Para quién es">
              <button type="button" aria-pressed={everyone} disabled={employees.length === 0} onClick={() => setForm({ ...form, recipients: everyone ? [] : employees.map(({ id }) => id) })}>👥 Todo el equipo</button>
              {employees.map(({ id, full_name: name, role }) => {
                const chosen = form.recipients.includes(id);
                return <button key={id} type="button" aria-pressed={chosen} onClick={() => setForm({ ...form, recipients: chosen ? form.recipients.filter((other) => other !== id) : [...form.recipients, id] })}>{chosen && "✓ "}{name} · {staffRoleNames[role]}</button>;
              })}
            </div>
            <label className="staff-field">Mensaje<textarea required rows={4} maxLength={1000} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></label>
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || form.recipients.length === 0 || !form.body.trim()}>{busy ? "Enviando…" : everyone ? "Enviar a todo el equipo" : form.recipients.length > 1 ? `Enviar a ${form.recipients.length} personas` : "Enviar"}</button>{form.recipients.length === 0 && <small>Elige a quién se lo envías.</small>}</div>
          </form>
        </section>
      )}
    </>
  );
}
