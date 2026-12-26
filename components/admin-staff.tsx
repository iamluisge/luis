"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { formatPhone } from "@/lib/dominican-republic";
import { staffRoleNames, type StaffRole } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Account = { id: string; full_name: string; email: string; phone: string | null; document: string | null; role: "customer" | StaffRole };

const roles = Object.keys(staffRoleNames) as StaffRole[];
const roleHints: Record<StaffRole, string> = {
  admin: "Ve y hace todo.",
  seller: "Registra y edita clientes, hace apartados, los confirma, los anula o los cancela.",
  packer: "Imprime los conduces, comprueba los artículos y empaca.",
  delivery: "Solo ve los pedidos que se le asignan; los entrega y los cobra.",
};
const emptyForm = { name: "", phone: "", document: "", email: "", password: "", role: "" as "" | StaffRole };
const errors: Record<string, string> = {
  EMAIL_TAKEN: "Ese correo ya tiene una cuenta. Búscala abajo, en «Cuentas de clientes», para darle un puesto.",
  PHONE_TAKEN: "Ese teléfono ya está en otra cuenta.",
  INVALID_PHONE: "El teléfono debe tener código 809, 829 o 849 y 7 dígitos más.",
  INVALID_EMAIL: "Revisa el correo electrónico.",
  INVALID_PASSWORD: "La contraseña debe tener entre 8 y 72 caracteres.",
  INVALID_NAME: "Escribe el nombre completo.",
};

export default function AdminStaff() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useState("");
  const [changingPassword, setChangingPassword] = useState<Account | null>(null);
  const [password, setPassword] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("admin_list_accounts");
    if (error) {
      console.error("No se pudieron cargar las cuentas.", error);
      setErrorMessage("No se pudieron cargar las cuentas. Recarga la página.");
      return;
    }
    setAccounts(data as Account[]);
  }, [supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) return <p>Solo la administración puede ver los empleados.</p>;

  function showError(error: { message: string }, fallback: string) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error(fallback, error);
    setErrorMessage(known ? errors[known] : fallback);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_create_staff", {
      p_name: form.name, p_phone: form.phone, p_document: form.document, p_email: form.email, p_password: form.password, p_role: form.role,
    });
    setBusy(false);
    if (error) return showError(error, "No se pudo crear el empleado. Inténtalo otra vez.");
    setNotice(`${form.name.trim()} ya puede entrar en la página de inicio de sesión con ${form.email.trim().toLowerCase()} y la contraseña que pusiste.`);
    setForm(emptyForm);
    setFormOpen(false);
    await load();
  }

  async function changeRole(account: Account, role: Account["role"]) {
    if (!supabase) return;
    const name = account.full_name || account.email;
    if (!window.confirm(role !== "customer"
      ? `¿Dar a ${name} (${account.email}) el puesto de ${staffRoleNames[role]}?${role === "admin" ? " Podrá ver y cambiar todo." : ""}`
      : `¿Quitar a ${name} el acceso al sistema?`)) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_staff_role", { p_account: account.id, p_role: role });
    setBusy(false);
    if (error) return showError(error, "No se pudo cambiar el puesto. Inténtalo otra vez.");
    setNotice(role !== "customer" ? `${name} ahora es ${staffRoleNames[role]}.` : `${name} ya no tiene acceso al sistema.`);
    await load();
  }

  async function savePassword(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !changingPassword) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_staff_password", { p_account: changingPassword.id, p_password: password });
    setBusy(false);
    if (error) return showError(error, "No se pudo cambiar la contraseña. Inténtalo otra vez.");
    setNotice(`Contraseña de ${changingPassword.full_name || changingPassword.email} cambiada.`);
    setChangingPassword(null);
  }

  const query = search.trim().toLocaleLowerCase("es");
  const employees = (accounts ?? []).filter((account) => account.role !== "customer");
  const customers = query.length < 2 ? [] : (accounts ?? []).filter((account) =>
    account.role === "customer" && `${account.full_name} ${account.email}`.toLocaleLowerCase("es").includes(query)).slice(0, 20);

  function roleSelect(account: Account) {
    return (
      <select className="staff-role" aria-label={`Puesto de ${account.full_name || account.email}`} value={account.role} disabled={busy} onChange={(event) => void changeRole(account, event.target.value as Account["role"])}>
        {roles.map((role) => <option key={role} value={role}>{staffRoleNames[role]}</option>)}
        <option value="customer">Sin acceso</option>
      </select>
    );
  }

  return (
    <>
      <div className="staff-heading">
        <h1>Empleados</h1>
        {!formOpen && <button className="staff-button" type="button" onClick={() => { setFormOpen(true); setNotice(""); setErrorMessage(""); }}>Crear empleado</button>}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !changingPassword && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {formOpen && (
        <form className="staff-card staff-form" autoComplete="off" onSubmit={create}>
          <h2>Crear empleado</h2>
          <label>Nombre completo<input required autoFocus minLength={2} maxLength={100} value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Puesto
            <select required value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as StaffRole })}>
              <option value="" disabled>Elige el puesto</option>
              {roles.map((role) => <option key={role} value={role}>{staffRoleNames[role]}</option>)}
            </select>
          </label>
          <label>Teléfono<input required type="tel" inputMode="tel" placeholder="809-000-0000" value={form.phone} onChange={(event) => setForm({ ...form, phone: event.target.value })} /></label>
          <label>Cédula (opcional)<input maxLength={30} value={form.document} onChange={(event) => setForm({ ...form, document: event.target.value })} /></label>
          <label>Correo para entrar<input required type="email" autoComplete="off" value={form.email} onChange={(event) => setForm({ ...form, email: event.target.value })} /></label>
          <label>Contraseña (mínimo 8 caracteres)<input required minLength={8} maxLength={72} autoComplete="new-password" spellCheck={false} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
          {form.role && <p><strong>{staffRoleNames[form.role]}:</strong> {roleHints[form.role]}</p>}
          <div className="staff-form-buttons">
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Creando…" : "Crear empleado"}</button>
            <button className="staff-button is-light" type="button" onClick={() => { setFormOpen(false); setErrorMessage(""); }}>Volver</button>
          </div>
        </form>
      )}

      <section className="staff-card">
        {!accounts && !errorMessage && <p>Cargando…</p>}
        <ul className="staff-list">
          {employees.map((account) => (
            <li key={account.id}>
              <span><strong>{account.full_name || "Sin nombre"}</strong><br />{account.email}{account.phone && ` · ${formatPhone(account.phone)}`}{account.document && ` · ${account.document}`}</span>
              {account.id === staff.id ? <span>{staffRoleNames[staff.role]} (tú)</span> : (
                <span className="staff-row-buttons">
                  {roleSelect(account)}
                  <button type="button" disabled={busy} onClick={() => { setChangingPassword(account); setPassword(""); setNotice(""); setErrorMessage(""); }}>Cambiar contraseña</button>
                </span>
              )}
            </li>
          ))}
        </ul>
      </section>

      <section className="staff-card">
        <h2>Cuentas de clientes</h2>
        <label className="staff-field">Para dar un puesto a alguien que ya tiene cuenta en la web, búscalo por nombre o correo<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <ul className="staff-list">
          {customers.map((account) => <li key={account.id}><span><strong>{account.full_name || "Sin nombre"}</strong><br />{account.email}</span>{roleSelect(account)}</li>)}
        </ul>
        {query.length >= 2 && customers.length === 0 && <p>No hay cuentas con ese nombre o correo.</p>}
      </section>

      {changingPassword && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="password-title" autoComplete="off" onSubmit={savePassword}>
            <h2 id="password-title">Contraseña nueva</h2>
            <p>{changingPassword.full_name || changingPassword.email}. Tendrá que entrar otra vez con ella.</p>
            <label className="staff-field">Contraseña (mínimo 8 caracteres)<input required autoFocus minLength={8} maxLength={72} autoComplete="new-password" spellCheck={false} value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons">
              <button className="staff-button" type="submit" disabled={busy}>Guardar</button>
              <button className="staff-button is-light" type="button" onClick={() => { setChangingPassword(null); setErrorMessage(""); }}>Volver</button>
            </div>
          </form>
        </div>
      )}
    </>
  );
}
