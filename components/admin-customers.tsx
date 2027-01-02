"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { reactivationDeposit } from "@/components/code-cancelled";
import { SendCodeDeposit } from "@/components/code-deposits";
import CompleteData from "@/components/complete-data";
import CustomerFields from "@/components/customer-fields";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { customerPhone, emptyCustomer, formatPhone, type CustomerForm } from "@/lib/dominican-republic";
import { translate } from "@/lib/i18n";
import { keep, recall } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type PriceType = "wholesale" | "retail";

type Customer = {
  id: string;
  code: string;
  first_name: string;
  last_name: string | null;
  phone: string | null;
  /** El que anotó la tienda. El de su cuenta de la página sale aparte. */
  email: string | null;
  province: string | null;
  municipality: string | null;
  sector: string | null;
  address: string | null;
  legacy_code: string | null;
  import_note: string | null;
  needs_data: boolean;
  is_active: boolean;
  cancel_reason: string | null;
  permanently_cancelled: boolean;
  reactivated_at: string | null;
  price_type: PriceType | null;
  delivery_routes: { name: string } | null;
};

const columns = "id, code, first_name, last_name, phone, email, province, municipality, sector, address, legacy_code, import_note, needs_data, is_active, cancel_reason, permanently_cancelled, reactivated_at, price_type, delivery_routes!customers_route_id_fkey(name)";
const pageSize = 50;
const priceTypes: Record<PriceType | "", string> = { "": "Por definir", wholesale: "Mayorista", retail: "Detalle" };
const fullName = (customer: { first_name: string; last_name: string | null }) => [customer.first_name, customer.last_name].filter(Boolean).join(" ");
const icons = {
  search: "M11 18a7 7 0 1 0 0-14 7 7 0 0 0 0 14ZM16 16l5 5",
  phone: "M6 3h3l2 5-2.500 1.500a11 11 0 0 0 6 6L16 13l5 2v3a3 3 0 0 1-3 3C10 21 3 14 3 6a3 3 0 0 1 3-3Z",
  mail: "M4 6h16v12H4ZM4 7l8 6 8-6",
  pin: "M12 21s7-6 7-11a7 7 0 0 0-14 0c0 5 7 11 7 11ZM12 12.500a2.500 2.500 0 1 0 0-5 2.500 2.500 0 0 0 0 5Z",
  truck: "M3 6h11v10H3ZM14 9h4l3 4v3h-7ZM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  edit: "M4 20h4L19 9l-4-4L4 16ZM13 7l4 4",
  ban: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM5.700 5.700l12.600 12.600",
  restore: "M4 12a8 8 0 1 0 2.500-5.800M4 4v5h5",
} as const;
const Icon = ({ name }: { name: keyof typeof icons }) => <svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[name]} /></svg>;
const spanish = (text: string, values?: Record<string, string | number>) => translate("es", text, values);

/** "SIN RUTA" es donde caen los que no tienen: no es una ruta, es un dato por completar. */
const routeOf = (customer: Customer) => customer.delivery_routes?.name === "SIN RUTA" ? undefined : customer.delivery_routes?.name;

export default function AdminCustomers() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [customers, setCustomers] = useState(() => recall<Customer[]>(staff.id, "clientes") ?? []);
  const [total, setTotal] = useState<number | null>(() => recall<number>(staff.id, "total de clientes") ?? null);
  const [search, setSearch] = useState("");
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [form, setForm] = useState<CustomerForm>(emptyCustomer);
  const [editing, setEditing] = useState<Customer | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [changingStatus, setChangingStatus] = useState<Customer | null>(null);
  const [cancelReason, setCancelReason] = useState("");
  /** A quien el administrador principal le va a quitar la cancelación. */
  const [revoking, setRevoking] = useState<Customer | null>(null);
  /** Los que ya mandaron el depósito para activar su código. */
  const [paidCodes, setPaidCodes] = useState<string[]>([]);
  /** El correo con que cada cliente entra a la página. */
  const [webEmails, setWebEmails] = useState<Record<string, string>>({});
  const [email, setEmail] = useState("");
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef(0);
  const canUse = staff.role === "admin" || staff.role === "seller";

  const load = useCallback(async () => {
    if (!supabase) return;
    const request = ++lastRequest.current;
    // Mismo formato que "search_text" en la base de datos: sin tildes, y los
    // teléfonos solo con sus 10 dígitos aunque se escriban con espacios o guiones.
    const typed = search.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
    const query = /^[\d\s()+.-]+$/.test(typed)
      ? typed.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "")
      : typed.replace(/\s+/g, " ").replace(/[\\%_]/g, "\\$&");
    let clientQuery = supabase.from("customers").select(columns, { count: "exact" });
    if (query) clientQuery = clientQuery.ilike("search_text", `%${query}%`);
    if (onlyIncomplete) clientQuery = clientQuery.eq("needs_data", true);
    const { data, error, count } = await clientQuery.order("created_at", { ascending: false }).order("code", { ascending: false }).limit(limit);
    if (request !== lastRequest.current) return;
    if (error) {
      reportBackground("No se pudieron cargar los clientes.", error);
      setErrorMessage("No se pudieron cargar los clientes. Recarga la página.");
      return;
    }
    setCustomers(data as unknown as Customer[]);
    setTotal(count ?? data.length);
    void supabase.rpc("customer_web_emails", { p_customers: (data as unknown as Customer[]).map(({ id }) => id) }).then(({ data: found, error: emailError }) => {
      if (emailError) reportBackground("No se pudieron cargar los correos de los clientes.", emailError);
      else setWebEmails((current) => ({ ...current, ...found as Record<string, string> }));
    });
    void supabase.rpc("pending_code_deposits").then(({ data: paid, error: paidError }) => {
      if (paidError) reportBackground("No se pudieron cargar los depósitos de los códigos.", paidError);
      else if (request === lastRequest.current) setPaidCodes(paid as string[]);
    });
    if (!query && !onlyIncomplete && limit === pageSize) {
      keep(staff.id, "clientes", data);
      keep(staff.id, "total de clientes", count ?? data.length);
    }
  }, [limit, onlyIncomplete, search, staff.id, supabase]);

  useEffect(() => {
    if (!canUse) return;
    const timer = window.setTimeout(() => void load(), search ? 250 : 0);
    return () => window.clearTimeout(timer);
  }, [canUse, load, search]);

  useLive(["customers"], load, { on: canUse });

  const openForm = useCallback((customer: Customer | null) => {
    setEditing(customer);
    setForm(customer ? {
      firstName: customer.first_name,
      lastName: customer.last_name ?? "",
      areaCode: customer.phone?.slice(0, 3) ?? "",
      phoneNumber: customer.phone?.slice(3) ?? "",
      province: customer.province ?? "",
      municipality: customer.municipality ?? "",
      sector: customer.sector ?? "",
      address: customer.address ?? "",
    } : emptyCustomer);
    setEmail(customer?.email ?? "");
    // Se abrió por un enlace, antes de que estuviera en la lista.
    if (customer) void supabase?.rpc("customer_web_emails", { p_customers: [customer.id] }).then(({ data }) => { if (data) setWebEmails((current) => ({ ...current, ...data as Record<string, string> })); });
    setNotice("");
    setErrorMessage("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }, [supabase]);

  // Con «?completar=» se llegó por el botón de un cliente: su ficha se abre sola.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("completar");
    if (!supabase || !canUse || !wanted) return;
    let active = true;
    void supabase.from("customers").select(columns).eq("id", wanted).maybeSingle().then(({ data, error }) => {
      if (!active) return;
      window.history.replaceState(null, "", window.location.pathname);
      if (data) return openForm(data as unknown as Customer);
      console.error("No se pudo abrir la ficha del cliente.", error);
      setErrorMessage("No se pudo abrir la ficha de ese cliente. Búscalo aquí abajo.");
    });
    return () => { active = false; };
  }, [canUse, openForm, supabase]);

  if (!canUse) return <p>Tu puesto no tiene acceso a los clientes.</p>;

  async function saveCustomer(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const phone = customerPhone(form);
    if (!phone) {
      setErrorMessage("El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.");
      return;
    }
    const row = {
      first_name: form.firstName.trim(),
      last_name: form.lastName.trim(),
      phone,
      province: form.province,
      municipality: form.municipality,
      sector: form.sector.trim(),
      address: form.address.trim(),
      email: email.trim().toLowerCase() || null,
    };
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const table = supabase.from("customers");
    const { data, error } = await (editing
      ? table.update(row).eq("id", editing.id)
      : table.insert(row)).select(columns).single();
    if (error) {
      if (error.code === "23505") {
        const { data: owner } = await supabase.from("customers").select("code, first_name, last_name").eq("phone", phone).maybeSingle();
        setErrorMessage(`El teléfono ${formatPhone(phone)} ya está registrado${owner ? ` a nombre de ${fullName(owner)} (${owner.code})` : ""}.`);
      } else {
        console.error("No se pudo guardar el cliente.", error);
        setErrorMessage(error.message.includes("customers_email_check") ? "Revisa el correo: no está bien escrito." : error.code === "23514" ? "Revisa los datos: todos los campos con * son obligatorios." : "No se pudo guardar el cliente. Inténtalo otra vez.");
      }
      setBusy(false);
      return;
    }
    const saved = data as unknown as Customer;
    setNotice(`${fullName(saved)} · código ${saved.code} · ${routeOf(saved) ? `ruta ${routeOf(saved)}` : "todavía no tiene ruta: revisa su provincia y su municipio"}.`);
    setFormOpen(false);
    setBusy(false);
    await load();
  }

  async function cancelCode(customer: Customer) {
    if (!supabase) return;
    const name = `${fullName(customer)} (${customer.code})`;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_customer_status", { p_customer: customer.id, p_active: false, p_reason: cancelReason });
    setBusy(false);
    setChangingStatus(null);
    if (error) {
      console.error("No se pudo cambiar el estado del cliente.", error);
      setErrorMessage("No se pudo cancelar el código. Inténtalo otra vez.");
      return;
    }
    setNotice(`Código de ${name} cancelado.${customer.phone ? " Se le avisa solo por WhatsApp en unos minutos." : " No tiene teléfono, así que no se le pudo avisar por WhatsApp."}`);
    await load();
  }

  async function revoke(customer: Customer) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_revoke_code_cancellation", { p_customer: customer.id });
    setBusy(false);
    setRevoking(null);
    if (error) {
      console.error("No se pudo revocar la cancelación.", error);
      setErrorMessage(error.message.includes("DEPOSIT_PENDING") ? "Este cliente ya mandó el depósito. Confírmalo o recházalo primero en Pagos y depósitos." : error.message.includes("WRONG_STATUS") ? "Ese código ya está activo." : "No se pudo revocar la cancelación. Inténtalo otra vez.");
    } else setNotice(`Cancelación revocada: el código de ${fullName(customer)} (${customer.code}) está activo otra vez.${customer.phone ? " Se le avisa solo por WhatsApp en unos minutos." : ""}`);
    await load();
  }

  async function changePriceType(customer: Customer, type: PriceType | "") {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_customer_price_type", { p_customer: customer.id, p_type: type || null });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el tipo de cliente.", error);
      setErrorMessage("No se pudo cambiar el tipo de cliente. Inténtalo otra vez.");
      return;
    }
    setCustomers((current) => current.map((item) => item.id === customer.id ? { ...item, price_type: type || null } : item));
  }

  return (
    <>
      <div className="staff-heading">
        <div><h1>Clientes</h1><p className="staff-lead">{total === null ? "Cargando…" : <>{total.toLocaleString("es-DO")} {total === 1 ? "cliente" : "clientes"}{search.trim() && " con esa búsqueda"}{onlyIncomplete && " con datos por completar"}</>}</p></div>
        {!formOpen && <button className="staff-button" type="button" onClick={() => openForm(null)}>Registrar cliente</button>}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {changingStatus && !changingStatus.is_active && (
        <SendCodeDeposit customer={{ id: changingStatus.id, name: `${fullName(changingStatus)} · ${changingStatus.code}` }} onClose={() => setChangingStatus(null)} onSent={() => {
          setChangingStatus(null);
          setErrorMessage("");
          setNotice(`Depósito de ${fullName(changingStatus)} enviado. Su código se activa cuando administración lo confirme en Pagos y depósitos.`);
          window.dispatchEvent(new Event("winkel-orders"));
          void load();
        }} />
      )}
      {changingStatus?.is_active && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="status-title">
            <h2 id="status-title">Cancelar código</h2>
            <p><strong>{fullName(changingStatus)}</strong> · {changingStatus.code}</p>
            <p>No podrá comprar en la página ni nadie podrá hacerle apartados, y los que tenga sin abono se eliminan. Se le avisa solo por WhatsApp.</p>
            <p>Para reactivarlo tiene que depositar RD${reactivationDeposit} y que se confirme el pago. <strong>{staff.isOwner ? "Solo tú puedes revocar la cancelación." : "Solo el administrador principal puede revocarla."}</strong></p>
            <label className="staff-field">Motivo (opcional, solo lo ve el personal)<input maxLength={200} placeholder="Ejemplo: no recibió su pedido dos veces" value={cancelReason} onChange={(event) => setCancelReason(event.target.value)} /></label>
            <div className="staff-form-buttons">
              <button className="staff-button" type="button" disabled={busy} onClick={() => void cancelCode(changingStatus)}>{busy ? "Cancelando…" : "Sí, cancelar el código"}</button>
              <button className="staff-button is-light" type="button" autoFocus onClick={() => setChangingStatus(null)}>Volver</button>
            </div>
          </div>
        </div>
      )}

      {revoking && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="revoke-title">
            <h2 id="revoke-title">{revoking.permanently_cancelled ? "Revocar cancelación permanente" : "Revocar cancelación"}</h2>
            <p><strong>{fullName(revoking)}</strong> · {revoking.code}</p>
            <p>Su código se activa ahora mismo, sin depósito. Queda como si nunca se hubiera cancelado: sus pedidos cancelados vuelven a contar desde cero. Se le avisa solo por WhatsApp.</p>
            <div className="staff-form-buttons">
              <button className="staff-button" type="button" disabled={busy} onClick={() => void revoke(revoking)}>{busy ? "Revocando…" : "Sí, revocar"}</button>
              <button className="staff-button is-light" type="button" autoFocus onClick={() => setRevoking(null)}>Volver</button>
            </div>
          </div>
        </div>
      )}

      {formOpen && (
        <form className="staff-card staff-form" onSubmit={saveCustomer}>
          <h2>{editing ? `${fullName(editing)} · ${editing.code}` : "Registrar cliente"}</h2>
          {editing?.needs_data && <p className="staff-warning" role="alert"><strong>Completa los datos antes de hacerle un pedido o apartado.</strong>{!routeOf(editing) && <><br />No tiene ruta: elige su provincia y su municipio, y el sistema se la pone.</>}{editing.import_note && <><br />{editing.import_note}</>}</p>}
          <CustomerFields value={form} onChange={setForm} t={spanish} />
          {editing && webEmails[editing.id]
            ? <label>Correo de su cuenta en la página<input type="email" readOnly value={webEmails[editing.id]} title="Lo cambia el mismo cliente en la página, en su cuenta." /></label>
            : <label>Correo (opcional)<input type="email" autoComplete="off" maxLength={254} placeholder="nombre@correo.com" value={email} onChange={(event) => setEmail(event.target.value)} /></label>}
          <p>El código{editing ? "" : " (WIN-00001, WIN-00002…)"} y la ruta los pone el sistema.</p>
          <div className="staff-form-buttons">
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : editing ? "Guardar cambios" : "Registrar cliente"}</button>
            <button className="staff-button is-light" type="button" onClick={() => { setFormOpen(false); setErrorMessage(""); }}>Volver</button>
          </div>
        </form>
      )}

      <section className="staff-card">
        <label className="staff-field customer-search">Buscar por nombre, código, teléfono, municipio o sector<span><Icon name="search" /><input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); }} /></span></label>
        <label className="customer-switch"><input type="checkbox" role="switch" checked={onlyIncomplete} onChange={(event) => { setOnlyIncomplete(event.target.checked); setLimit(pageSize); }} />Solo con datos por completar</label>
        <ul className="customer-prices">
          <li><strong>Por definir</strong>Su primera compra decide: con 6 artículos o más, iguales o distintos, sale al por mayor.</li>
          <li className="is-wholesale"><strong>Mayorista</strong>Precio al por mayor desde 1 artículo.</li>
          <li className="is-retail"><strong>Detalle</strong>Siempre precio al detalle.</li>
        </ul>
        <ul className="customer-cards">
          {customers.map((customer) => {
            const mail = webEmails[customer.id] ?? customer.email;
            return (
              <li key={customer.id} className={customer.is_active ? undefined : "is-cancelled"}>
                <div className="customer-who">
                  <i aria-hidden="true">{[customer.first_name, customer.last_name].map((name) => name?.trim()[0] ?? "").join("").toUpperCase()}</i>
                  <div>
                    <strong>{fullName(customer)}</strong>
                    <span className="customer-code">{customer.code}</span>
                    {customer.legacy_code && <small>Código anterior: {customer.legacy_code}</small>}
                  </div>
                </div>
                <div className="customer-facts">
                  <span><Icon name="phone" />{customer.phone ? formatPhone(customer.phone) : "Sin teléfono"}</span>
                  {mail && <span><Icon name="mail" />{mail}</span>}
                  <span><Icon name="pin" /><span>{[customer.sector, customer.municipality, customer.province].filter(Boolean).join(", ") || "Sin zona"}{customer.address && <small>{customer.address}</small>}</span></span>
                </div>
                <div className="customer-tags">
                  <span className={`customer-tag ${routeOf(customer) ? "is-route" : "is-out"}`}><Icon name="truck" />{routeOf(customer) ?? "Falta la ruta"}</span>
                  {staff.role === "admin" ? (
                    <select className={`customer-price is-${customer.price_type ?? "open"}`} aria-label={`Precios de ${customer.code}`} disabled={busy} value={customer.price_type ?? ""} onChange={(event) => void changePriceType(customer, event.target.value as PriceType | "")}>
                      {Object.entries(priceTypes).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                  ) : <span className={`customer-tag is-${customer.price_type ?? "open"}`}>{priceTypes[customer.price_type ?? ""]}</span>}
                  {(customer.needs_data || !routeOf(customer)) && <><CompleteData customerId={customer.id} name={fullName(customer)} onOpen={() => openForm(customer)} />{customer.import_note && <small>{customer.import_note}</small>}</>}
                  {!customer.is_active && <><span className="customer-tag is-out">{customer.permanently_cancelled ? "Cancelado permanente" : "Código cancelado"}</span>{paidCodes.includes(customer.id) && <span className="customer-tag is-waiting">Depósito por confirmar</span>}<small>{customer.cancel_reason}</small></>}
                  {customer.is_active && customer.reactivated_at && <><span className="customer-tag is-back">Reactivado</span><small>Una falta más lo cancela para siempre</small></>}
                </div>
                <div className="customer-actions">
                  <button className="is-edit" type="button" aria-label={`Editar ${customer.code}`} onClick={() => openForm(customer)}><Icon name="edit" />Editar</button>
                  {(customer.is_active ? staff.role === "admin" : !customer.permanently_cancelled && !paidCodes.includes(customer.id)) && (
                    <button className={customer.is_active ? "is-cancel" : "is-restore"} type="button" disabled={busy} aria-label={`${customer.is_active ? "Cancelar" : "Reactivar"} ${customer.code}`} onClick={() => { setCancelReason(""); setChangingStatus(customer); }}>
                      <Icon name={customer.is_active ? "ban" : "restore"} />{customer.is_active ? "Cancelar código" : "Reactivar"}
                    </button>
                  )}
                  {staff.isOwner && !customer.is_active && <button className="is-revoke" type="button" disabled={busy} aria-label={`Revocar la cancelación de ${customer.code}`} onClick={() => setRevoking(customer)}><Icon name="restore" />Revocar cancelación</button>}
                </div>
              </li>
            );
          })}
        </ul>
        {total === 0 && <p>{search.trim() || onlyIncomplete ? "No hay clientes con esa búsqueda." : "Todavía no hay clientes registrados."}</p>}
        {total !== null && total > customers.length && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
      </section>
    </>
  );
}
