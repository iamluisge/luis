"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import NewsCenter from "@/components/news-center";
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
  const [form, setForm] = useState({ recipient: "", body: "" });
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
    } else setMessages(data);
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

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("send_staff_message", { p_recipient: form.recipient, p_body: form.body });
    setBusy(false);
    if (error) {
      console.error("No se pudo enviar el mensaje.", error);
      setErrorMessage("No se pudo enviar el mensaje. Inténtalo otra vez.");
      return;
    }
    setNotice(`Mensaje enviado a ${employees.find((employee) => employee.id === form.recipient)?.full_name}.`);
    setForm({ recipient: "", body: "" });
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
            <li key={message.id}>
              <span>{content(message)}<small>{shortDate(message.created_at)}{message.recipient_id !== staff.id && ` · Para ${message.recipient_name}`}{message.done_at && ` · Realizada ${shortDate(message.done_at)}`}</small></span>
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
          <form className="staff-form" onSubmit={send}>
            <label>Para
              <select required value={form.recipient} onChange={(event) => setForm({ ...form, recipient: event.target.value })}>
                <option value="" disabled>Elige el empleado</option>
                {employees.map((employee) => <option key={employee.id} value={employee.id}>{employee.full_name} · {staffRoleNames[employee.role]}</option>)}
              </select>
            </label>
            <label>Mensaje<input required maxLength={1000} value={form.body} onChange={(event) => setForm({ ...form, body: event.target.value })} /></label>
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Enviar</button></div>
          </form>
        </section>
      )}
    </>
  );
}
