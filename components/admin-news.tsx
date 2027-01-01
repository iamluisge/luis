"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent, useRef } from "react";
import { useStaff } from "@/components/admin-shell";
import NewsCenter, { glowOf } from "@/components/news-center";
import NewsIcon from "@/components/news-icon";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { isCreditAlert, lookOf, messageKind, messageKinds } from "@/lib/news-looks";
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
  /** Los que faltan, aunque se estén viendo los realizados. */
  const [waiting, setWaiting] = useState<number | null>(null);
  const [employees, setEmployees] = useState<{ id: string; full_name: string; role: StaffRole }[]>([]);
  const [form, setForm] = useState<{ recipients: string[]; body: string }>({ recipients: [], body: "" });
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const loadedRef = useRef(false);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const query = supabase.from("staff_messages").select(columns);
    const { data, error } = await (done ? query.not("done_at", "is", null) : query.is("done_at", null))
      .order("created_at", { ascending: false }).limit(100).returns<Message[]>();
    if (error) {
      reportBackground("No se pudieron cargar las novedades.", error);
      // Con los mensajes ya en pantalla no se avisa: se piden otra vez solos.
      if (!loadedRef.current) setErrorMessage("No se pudieron cargar las novedades. Recarga la página.");
      return;
    }
    if (!loadedRef.current) setErrorMessage("");
    loadedRef.current = true;
    const shown = done ? data : data.filter(({ body }) => !isCreditAlert(body));
    setMessages(shown);
    if (!done) setWaiting(shown.length);
  }, [done, supabase]);

  useEffect(() => {
    void load();
    window.addEventListener("winkel-news", load);
    return () => window.removeEventListener("winkel-news", load);
  }, [load]);
  useLive(["messages"], load);

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    void supabase.from("profiles").select("id, full_name, role").neq("role", "customer").neq("id", staff.id).order("full_name").returns<typeof employees>().then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar los empleados.", error);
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
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <NewsCenter messages={waiting} />
      <section className="att-board news-board" id="mensajes" aria-label="Mensajes y tareas">
        <header>
          <div><h2>Mensajes y tareas</h2><p>También los artículos que volvieron y un cliente quería.</p></div>
          <div className="news-tabs" role="group" aria-label="Mensajes">
            <button type="button" aria-pressed={!done} onClick={() => { setMessages(null); setDone(false); }}>Pendientes{waiting ? ` (${waiting})` : ""}</button>
            <button type="button" aria-pressed={done} onClick={() => { setMessages(null); setDone(true); }}>Realizados</button>
          </div>
        </header>
        {!messages && !errorMessage && <p className="att-note">Cargando…</p>}
        {messages?.length === 0 && <p className="att-note">{done ? "Todavía no hay mensajes realizados." : "✓ No tienes mensajes pendientes."}</p>}
        {messages && messages.length > 0 && <div className="att-people">
          {messages.map((message) => {
            const kind = messageKind(message.body);
            return (
              <article key={message.id} className={message.done_at ? undefined : "is-new"} style={glowOf(lookOf(kind).color)}>
                <header><NewsIcon kind={kind} /><h3>{messageKinds[kind]}<small>{shortDate(message.created_at)}{message.recipient_id !== staff.id && ` · Para ${message.recipient_name}`}</small></h3>{message.done_at && <span className="att-state">✓ Realizada</span>}</header>
                <div className="news-words">{content(message)}</div>
                {message.done_at && <small>Realizada el {shortDate(message.done_at)}</small>}
                {!message.done_at && <footer>
                  {message.customers && message.inventory_variants && message.inventory_variants.stock > 0 && (isAdmin || staff.role === "seller") && <Link className="is-main" href={`/admin/pedidos/nuevo?cliente=${message.customers.id}`}>Hacer apartado</Link>}
                  <button type="button" disabled={busy} onClick={() => void complete(message)}>✓ Marcar como realizada</button>
                </footer>}
              </article>
            );
          })}
        </div>}
      </section>
      {isAdmin && (
        <section className="att-board news-board" aria-label="Enviar un mensaje o tarea">
          <header><div><h2>Enviar un mensaje o tarea</h2><p>Toca a quién va dirigido, escribe y envía. Winky se lo avisa.</p></div></header>
          <form className="news-form" onSubmit={send}>
            <div className="news-people" role="group" aria-label="Para quién es">
              <button type="button" aria-pressed={everyone} disabled={employees.length === 0} onClick={() => setForm({ ...form, recipients: everyone ? [] : employees.map(({ id }) => id) })}>👥 Todo el equipo</button>
              {employees.map(({ id, full_name: name, role }) => {
                const chosen = form.recipients.includes(id);
                return <button key={id} type="button" aria-pressed={chosen} onClick={() => setForm({ ...form, recipients: chosen ? form.recipients.filter((other) => other !== id) : [...form.recipients, id] })}>{chosen && "✓ "}{name}<small>{staffRoleNames[role]}</small></button>;
              })}
            </div>
            <label>Mensaje<textarea required rows={4} maxLength={1000} placeholder="Escribe aquí el mensaje o la tarea" value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></label>
            <div className="news-send"><button className="is-main" type="submit" disabled={busy || form.recipients.length === 0 || !form.body.trim()}>{busy ? "Enviando…" : everyone ? "Enviar a todo el equipo" : form.recipients.length > 1 ? `Enviar a ${form.recipients.length} personas` : "Enviar"}</button>{form.recipients.length === 0 && <small>Elige a quién se lo envías.</small>}</div>
          </form>
        </section>
      )}
    </>
  );
}
