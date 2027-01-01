"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import FaceCamera, { type FaceCapture } from "@/components/face-camera";
import { tenDigits, WhatsappCode } from "@/components/staff-whatsapp";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { prepareFaceReader } from "@/lib/face-reader";
import { hoursText, missingDatabase, needsDatabase, payRates, storeToday } from "@/lib/attendance";
import { formatPhone } from "@/lib/dominican-republic";
import { money } from "@/lib/orders";
import { isStaffRole, staffRoleNames, usernameField, usernameOf, type StaffRole } from "@/lib/staff";
import { readStaffWhatsapps } from "@/lib/staff-whatsapps";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Account = { id: string; full_name: string; email: string; document: string | null; role: "customer" | StaffRole; is_owner: boolean };

/** Se escribe el sueldo del mes; la nómina trabaja con la quincena, que es la mitad. */
const halfOf = (monthly: string) => Math.round(Number(monthly) * 50) / 100;
type StaffFile = { id: string; biweekly: number | null; hired_on: string | null; has_face: boolean; face_photo: string | null; /** Minutos al día desde casa. */ remote?: number | null };
type Files = { full_day: number; employees: StaffFile[] };
/** Los que marcan asistencia. El delivery cobra por nómina, pero no marca. */
const worksInStore = (role: string) => role === "admin" || role === "seller" || role === "packer";

const roles = Object.keys(staffRoleNames) as StaffRole[];
const roleHints: Record<StaffRole, string> = {
  admin: "Ve y hace todo.",
  seller: "Registra y edita clientes, hace apartados, los confirma, los anula o los cancela.",
  packer: "Imprime las pre-facturas, comprueba los artículos y empaca.",
  delivery: "Solo ve los pedidos que se le asignan; los entrega y los cobra.",
};
const emptyForm = { name: "", whatsapp: "", document: "", username: "", password: "", role: "" as "" | StaffRole, salary: "", hired: "", remote: "" };
const errors: Record<string, string> = {
  USERNAME_TAKEN: "Ese usuario ya existe. Escribe otro.",
  INVALID_USERNAME: "El usuario lleva de 3 a 30 letras o números, sin espacios, acentos ni ñ. Puede llevar puntos o guiones en medio.",
  EMAIL_TAKEN: "Ese correo ya tiene otra cuenta.",
  OWNER_ONLY: "Solo el administrador principal puede cambiar su propia cuenta.",
  INVALID_EMAIL: "Revisa el correo electrónico.",
  INVALID_PASSWORD: "La contraseña debe tener entre 8 y 72 caracteres.",
  INVALID_NAME: "Escribe el nombre completo: nombre y apellido.",
  INVALID_ROLE: "Elige el puesto.",
  INVALID_SALARY: "Revisa el sueldo mensual.",
  INVALID_REMOTE: "Las horas desde casa van de media hora a 16 horas al día.",
  INVALID_WHATSAPP: "El WhatsApp lleva 10 números, por ejemplo 809-555-0000.",
  WHATSAPP_TAKEN: "Ese WhatsApp ya lo tiene otro empleado.",
  OWN_ACCOUNT: "No puedes cambiar tu propio sueldo.",
  FACE_OF_ANOTHER: "Ese rostro ya está registrado en otro empleado.",
};
const fullName = { required: true, minLength: 2, maxLength: 100, pattern: "\\s*\\S+(\\s+\\S+)+\\s*", title: "Escribe nombre y apellido.", placeholder: "Nombre y apellido" };
const minutesOf = (hours: string) => Number(hours) > 0 ? Math.round(Number(hours) * 60) : null;
const missingRemote = "Falta un paso: ejecuta en Supabase el código de los empleados remotos.";
const roleTones: Record<StaffRole, string> = { admin: "violet", seller: "pink", packer: "amber", delivery: "cyan" };
const loginOf = (account: Account) => usernameOf(account.email) || account.email;

export default function AdminStaff() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [accounts, setAccounts] = useState<Account[] | null>(null);
  const [form, setForm] = useState(emptyForm);
  const [formOpen, setFormOpen] = useState(false);
  const [search, setSearch] = useState("");
  /** El puesto del cuadro que se tocó. */
  const [only, setOnly] = useState<StaffRole | null>(null);
  const [password, setPassword] = useState("");
  const [editing, setEditing] = useState<Account | null>(null);
  const [login, setLogin] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [files, setFiles] = useState<Files | null>(null);
  const [whatsapps, setWhatsapps] = useState<Record<string, string>>({});
  const [whatsapp, setWhatsapp] = useState("");
  /** Los que siguen sin confirmar con el código. */
  const [unconfirmed, setUnconfirmed] = useState<string[]>([]);
  /** El número que se acaba de confirmar aquí, y si se dejó para que el empleado lo confirme al entrar. */
  const [passed, setPassed] = useState("");
  const [atEntry, setAtEntry] = useState(false);
  const [salary, setSalary] = useState("");
  const [hired, setHired] = useState("");
  /** Horas al día desde casa; vacío si trabaja en la tienda. */
  const [remote, setRemote] = useState("");
  const [facing, setFacing] = useState<{ id: string; name: string } | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [faceResult, setFaceResult] = useState<{ status: "saving" | "saved" | "error"; text: string; photo: string } | null>(null);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const [{ data, error }, pay, phones] = await Promise.all([supabase.rpc("admin_list_accounts"), supabase.rpc("admin_staff_files"), readStaffWhatsapps()]);
    setWhatsapps(Object.fromEntries(phones.map((person) => [person.id, person.whatsapp])));
    setUnconfirmed(phones.filter(({ confirmed }) => confirmed === false).map(({ id }) => id));
    if (error) {
      reportBackground("No se pudieron cargar las cuentas.", error);
      setErrorMessage("No se pudieron cargar las cuentas. Recarga la página.");
      return;
    }
    setAccounts(data as Account[]);
    if (pay.error) {
      reportBackground("No se pudieron cargar los sueldos.", pay.error);
      setErrorMessage(needsDatabase(pay.error) ? missingDatabase : "No se pudieron cargar los sueldos. Recarga la página.");
    }
    setFiles(pay.error ? null : pay.data as Files);
  }, [supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);
  useLive(["staff"], load, { on: isAdmin && !busy, gap: 5 });

  if (!isAdmin) return <p>Solo la administración puede ver los empleados.</p>;

  function showError(error: { message: string }, fallback: string) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error(fallback, error);
    setErrorMessage(known ? errors[known] : fallback);
  }

  async function create(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const clocksIn = worksInStore(form.role) && !form.remote;
    if (clocksIn && needsCode(form.whatsapp)) return setErrorMessage(codeFirst);
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { data: created, error } = await supabase.rpc("admin_create_staff", {
      p_name: form.name, p_document: form.document, p_username: form.username, p_password: form.password, p_role: form.role,
    });
    if (error) {
      setBusy(false);
      return showError(error, "No se pudo crear el empleado. Inténtalo otra vez.");
    }
    const { error: phoneError } = clocksIn ? await supabase.rpc("admin_set_staff_whatsapp", { p_account: created, p_whatsapp: form.whatsapp }) : { error: null };
    if (phoneError) showError(phoneError, "El empleado se creó, pero su WhatsApp no se guardó. Ponlo en Editar.");
    const inStore = files !== null && worksInStore(form.role);
    const { error: payError } = files ? await supabase.rpc("admin_set_staff_pay", { p_account: created, p_biweekly: halfOf(form.salary), p_hired: form.hired || storeToday() }) : { error: null };
    const { error: remoteError } = inStore && staff.isOwner && form.remote ? await supabase.rpc("owner_set_remote", { p_account: created, p_minutes: minutesOf(form.remote) }) : { error: null };
    if (remoteError) showError(remoteError, needsDatabase(remoteError) ? missingRemote : "El empleado se creó, pero no quedó como remoto. Ponlo en Editar.");
    setBusy(false);
    if (payError) showError(payError, "El empleado se creó, pero su sueldo no se guardó. Ponlo en Editar.");
    if (inStore && staff.isOwner && !form.remote) openFace({ id: created as string, name: form.name.trim() });
    setNotice(`${form.name.trim()} ya puede entrar en la página de inicio de sesión con el usuario «${form.username.trim().toLowerCase()}» y la contraseña que pusiste.`);
    setForm(emptyForm);
    forgetCode();
    setFormOpen(false);
    await load();
  }

  function fileOf(account: Account) {
    return files?.employees.find((file) => file.id === account.id);
  }
  /** En «Editar» cuenta lo que se acaba de elegir. */
  const clocksInNow = (account: Account) => Boolean(fileOf(account) && worksInStore(account.role) && !remote);
  const codeFirst = "Falta confirmar el WhatsApp: envía el código y escríbelo.";
  const needsCode = (phone: string) => !atEntry && passed !== tenDigits(phone);
  function forgetCode() {
    setPassed("");
    setAtEntry(false);
  }
  /** El código que le llega al empleado y que la administración escribe aquí. */
  const whatsappCode = (phone: string, account?: string) => tenDigits(phone).length !== 10 ? null : passed === tenDigits(phone)
    ? <p className="phone-check is-done" role="status">✓ WhatsApp confirmado</p>
    : atEntry
      ? <p className="staff-whatsapp-later">El sistema le pedirá el código cuando entre. <button type="button" onClick={() => setAtEntry(false)}>Confirmarlo ahora</button></p>
      : <div className="staff-whatsapp-box"><WhatsappCode phone={phone} account={account} onPassed={() => { setPassed(tenDigits(phone)); setErrorMessage(""); }} /><button className="phone-check-other" type="button" onClick={() => { setAtEntry(true); setErrorMessage(""); }}>No está aquí: que lo confirme al entrar</button></div>;

  function openFace(person: { id: string; name: string }) {
    setAgreed(false);
    setFaceResult(null);
    setFacing(person);
    // Mientras se lee el aviso, el lector se va preparando.
    prepareFaceReader().catch((error) => console.warn("El lector de rostros se preparará al abrir la cámara.", error));
  }

  async function saveFace(capture: FaceCapture) {
    if (!supabase || !facing) return;
    const { photo } = capture;
    setFaceResult({ status: "saving", text: "Guardando el rostro…", photo });
    const { error } = await supabase.rpc("owner_save_face", { p_account: facing.id, p_descriptor: capture.descriptor, p_photo: photo });
    if (error) {
      const known = Object.keys(errors).find((code) => error.message.includes(code));
      if (!known) console.error("No se pudo registrar el rostro.", error);
      return setFaceResult({ status: "error", text: known ? errors[known] : "No se pudo registrar el rostro. Inténtalo otra vez.", photo });
    }
    setFaceResult({ status: "saved", text: `Rostro de ${facing.name} registrado. Ya puede marcar en Asistencia.`, photo });
    await load();
  }

  async function removeFace(account: Account) {
    if (!supabase || !await askConfirm({ kind: "undo", title: `¿Borrar el rostro de ${account.full_name}?`, text: "No podrá marcar hasta que lo registres otra vez.", confirm: "Borrar" })) return;
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("owner_remove_face", { p_account: account.id });
    if (error) return showError(error, "No se pudo borrar el rostro. Inténtalo otra vez.");
    setNotice(`Rostro de ${account.full_name} borrado.`);
    await load();
  }

  async function changeRole(account: Account, role: Account["role"]) {
    if (!supabase) return;
    const name = account.full_name || account.email;
    if (!await askConfirm(role !== "customer"
      ? { title: `¿Dar a ${name} (${loginOf(account)}) el puesto de ${staffRoleNames[role]}?`, text: role === "admin" ? "Podrá ver y cambiar todo." : undefined, confirm: "Dar el puesto" }
      : { kind: "undo", title: `¿Quitar a ${name} el acceso al sistema?`, confirm: "Quitar acceso" })) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_staff_role", { p_account: account.id, p_role: role });
    setBusy(false);
    if (error) return showError(error, "No se pudo cambiar el puesto. Inténtalo otra vez.");
    setNotice(role !== "customer" ? `${name} ahora es ${staffRoleNames[role]}.` : `${name} ya no tiene acceso al sistema.`);
    await load();
  }

  async function saveEdit(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !editing) return;
    const savedPhone = whatsapps[editing.id];
    const newPhone = Boolean(fileOf(editing)) && whatsapp.trim() !== "" && tenDigits(whatsapp) !== (savedPhone ?? "");
    if (newPhone && needsCode(whatsapp)) return setErrorMessage(codeFirst);
    // Si dejó el campo vacío, el número se borra, pero nunca sin preguntarle.
    const removesPhone = Boolean(fileOf(editing) && savedPhone) && whatsapp.trim() === "";
    if (removesPhone && !await askConfirm({
      kind: "undo", title: `¿Borrar el WhatsApp de ${editing.full_name.trim()}?`, amount: formatPhone(savedPhone), confirm: "Sí, borrar",
      notes: ["Ya no le llegará su reporte de pago por WhatsApp.", ...(clocksInNow(editing) ? ["Tampoco el aviso de que se acaba su almuerzo.", "El sistema le pedirá un número cuando vuelva a entrar."] : [])],
    })) return setWhatsapp(savedPhone);
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_update_staff", {
      p_account: editing.id, p_name: editing.full_name, p_login: login, p_document: editing.document ?? "",
    });
    if (error) {
      setBusy(false);
      return showError(error, "No se pudieron guardar los cambios. Inténtalo otra vez.");
    }
    if (newPhone || removesPhone || (fileOf(editing) && passed && passed === tenDigits(whatsapp))) {
      const { error: phoneError } = await supabase.rpc("admin_set_staff_whatsapp", { p_account: editing.id, p_whatsapp: whatsapp });
      if (phoneError) {
        setBusy(false);
        void load();
        if (removesPhone) {
          console.error("No se pudo borrar el WhatsApp del empleado.", phoneError);
          return setErrorMessage(phoneError.message.includes("INVALID_WHATSAPP") ? "El número todavía no se puede borrar: falta pegar en Supabase el archivo más reciente." : "Los datos se guardaron, pero el WhatsApp no se borró. Inténtalo otra vez.");
        }
        return showError(phoneError, needsDatabase(phoneError) ? "Los datos se guardaron, pero falta pegar en Supabase el archivo de los WhatsApp." : "Los datos se guardaron, pero el WhatsApp no. Inténtalo otra vez.");
      }
    }
    if (salary && editing.id !== staff.id) {
      const { error: payError } = await supabase.rpc("admin_set_staff_pay", { p_account: editing.id, p_biweekly: halfOf(salary), p_hired: hired || null });
      if (payError) {
        setBusy(false);
        void load();
        return showError(payError, "Los datos se guardaron, pero el sueldo no. Inténtalo otra vez.");
      }
    }
    if (staff.isOwner && fileOf(editing) && worksInStore(editing.role) && minutesOf(remote) !== (fileOf(editing)!.remote ?? null)) {
      const { error: remoteError } = await supabase.rpc("owner_set_remote", { p_account: editing.id, p_minutes: minutesOf(remote) });
      if (remoteError) {
        setBusy(false);
        void load();
        return showError(remoteError, needsDatabase(remoteError) ? missingRemote : "Los datos se guardaron, pero dónde trabaja no. Inténtalo otra vez.");
      }
    }
    if (password) {
      const { error: passwordError } = await (editing.id === staff.id
        ? supabase.auth.updateUser({ password })
        : supabase.rpc("admin_set_staff_password", { p_account: editing.id, p_password: password }));
      if (passwordError) {
        setBusy(false);
        void load();
        return showError(passwordError, "Los datos se guardaron, pero la contraseña no cambió. Inténtalo otra vez.");
      }
    }
    setBusy(false);
    // Su propio nombre también sale arriba, en el encabezado.
    if (editing.id === staff.id) return window.location.reload();
    setNotice(`Datos de ${editing.full_name.trim()} guardados. Para entrar usa «${login.trim().toLowerCase()}»${password ? " y la contraseña nueva" : ""}.`);
    setEditing(null);
    await load();
  }

  const query = search.trim().toLocaleLowerCase("es");
  const employees = (accounts ?? []).filter((account) => account.role !== "customer");
  const customers = query.length < 2 ? [] : (accounts ?? []).filter((account) =>
    account.role === "customer" && `${account.full_name} ${account.email}`.toLocaleLowerCase("es").includes(query)).slice(0, 20);

  /** Marca asistencia en la tienda: solo a ellos se les pide el WhatsApp, para el aviso del almuerzo. */
  const clocksIn = (account: Account) => Boolean(fileOf(account) && worksInStore(account.role) && !fileOf(account)!.remote);
  const ratesText = (monthly: string, hours: string) => {
    if (!files || !(Number(monthly) > 0)) return null;
    const rates = payRates(halfOf(monthly), minutesOf(hours) ?? files.full_day);
    return <p className="pay-split">Le pagas cada quincena<strong>{money(halfOf(monthly))}</strong><small>Por día {money(rates.day)} · Por hora {money(rates.hour)}</small></p>;
  };

  /** Si trabaja en la tienda o desde casa, y cuántas horas al día. Solo lo decide el administrador principal. */
  const workplace = (hours: string, change: (hours: string) => void) => (
    <fieldset className="work-place">
      <legend>¿Dónde trabaja?</legend>
      <div>
        <button type="button" aria-pressed={!hours} onClick={() => change("")}>En la tienda<small>Marca con su rostro</small></button>
        <button type="button" aria-pressed={Boolean(hours)} onClick={() => { if (!hours) change("8"); }}>Remoto, desde casa<small>Se cuenta su tiempo en el sistema</small></button>
      </div>
      {hours && <label className="staff-field">Horas que debe trabajar al día<input required type="number" inputMode="decimal" min={0.5} max={16} step={0.25} value={hours} onChange={(event) => change(event.target.value || " ")} /></label>}
      {hours && <p>De lunes a viernes, a cualquier hora. No marca con el rostro: su tiempo corre desde que entra con su usuario y mientras trabaja. Lo que no complete se le descuenta, y al otro día lo firma al entrar.</p>}
    </fieldset>
  );

  function roleSelect(account: Account) {
    return (
      <select className="staff-role" aria-label={`Puesto de ${account.full_name || account.email}`} value={account.role} disabled={busy} onChange={(event) => void changeRole(account, event.target.value as Account["role"])}>
        {roles.map((role) => <option key={role} value={role}>{staffRoleNames[role]}</option>)}
        <option value="customer">Sin acceso</option>
      </select>
    );
  }

  function startEdit(account: Account) {
    setEditing(account);
    forgetCode();
    setWhatsapp(whatsapps[account.id] ?? "");
    setLogin(account.is_owner ? account.email : usernameOf(account.email));
    setPassword("");
    setSalary(fileOf(account)?.biweekly ? String(fileOf(account)!.biweekly! * 2) : "");
    setHired(fileOf(account)?.hired_on ?? "");
    setRemote(fileOf(account)?.remote ? String(fileOf(account)!.remote! / 60) : "");
    setNotice("");
    setErrorMessage("");
  }

  function personCard(account: Account) {
    const file = fileOf(account);
    const name = account.full_name || "Sin nombre";
    const user = usernameOf(account.email);
    const phone = whatsapps[account.id];
    const facts: { label: string; value: string; missing?: boolean }[] = [
      { label: user ? "Usuario" : "Correo", value: user || account.email },
      ...(file ? [
        { label: "Sueldo al mes", value: file.biweekly ? money(file.biweekly * 2) : "Sin sueldo", missing: !file.biweekly },
        { label: "Cada quincena", value: file.biweekly ? money(file.biweekly) : "—" },
        { label: "WhatsApp", value: phone ? `${formatPhone(phone)}${unconfirmed.includes(account.id) ? " · sin confirmar" : " ✓"}` : "Sin WhatsApp", missing: !phone || unconfirmed.includes(account.id) },
        ...(worksInStore(account.role) ? [file.remote ? { label: "Trabaja", value: `Remoto, ${hoursText(file.remote)} al día` } : { label: "Rostro", value: file.has_face ? "Registrado ✓" : "Sin registrar", missing: !file.has_face }] : []),
      ] : []),
      ...(account.document ? [{ label: "Cédula", value: account.document }] : []),
    ];
    return (
      <article key={account.id} data-tone={account.is_owner ? "green" : isStaffRole(account.role) ? roleTones[account.role] : "gray"}>
        <header>
          <span className="att-face">{file?.face_photo ? <Image src={file.face_photo} alt="" width={60} height={60} unoptimized /> : name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase()}</span>
          <h3>{name}{account.id === staff.id && <small>Esta es tu cuenta</small>}</h3>
          {account.is_owner ? <span className="att-state"><i aria-hidden="true" />Administrador principal</span> : account.id === staff.id ? <span className="att-state"><i aria-hidden="true" />{staffRoleNames[staff.role]}</span> : roleSelect(account)}
        </header>
        <dl className="team-facts">{facts.map(({ label, value, missing }) => <div key={label} className={missing ? "is-missing" : undefined}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
        {!user && !account.is_owner && <p className="att-note">Ponle un usuario en Editar</p>}
        <footer>
          {(!account.is_owner || account.id === staff.id) && <button type="button" className="is-main" disabled={busy} onClick={() => startEdit(account)}>Editar</button>}
          {staff.isOwner && clocksIn(account) && <button type="button" disabled={busy} onClick={() => openFace({ id: account.id, name: account.full_name })}>{file!.has_face ? "Cambiar rostro" : "Registrar rostro"}</button>}
          {staff.isOwner && file?.has_face && <button type="button" disabled={busy} onClick={() => void removeFace(account)}>Borrar rostro</button>}
        </footer>
      </article>
    );
  }

  return (
    <>
      <div className="staff-heading">
        <h1>Empleados</h1>
        {!formOpen && <button className="staff-button" type="button" onClick={() => { setFormOpen(true); forgetCode(); setNotice(""); setErrorMessage(""); }}>Crear empleado</button>}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !editing && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {formOpen && (
        <form className="staff-card staff-form" autoComplete="off" onSubmit={create}>
          <h2>Crear empleado</h2>
          <label>Nombre completo<input {...fullName} autoFocus value={form.name} onChange={(event) => setForm({ ...form, name: event.target.value })} /></label>
          <label>Puesto
            <select required value={form.role} onChange={(event) => setForm({ ...form, role: event.target.value as StaffRole, remote: worksInStore(event.target.value) ? form.remote : "" })}>
              <option value="" disabled>Elige el puesto</option>
              {roles.map((role) => <option key={role} value={role}>{staffRoleNames[role]}</option>)}
            </select>
          </label>
          <label>Cédula (opcional)<input maxLength={30} value={form.document} onChange={(event) => setForm({ ...form, document: event.target.value })} /></label>
          <label>Usuario para entrar<input required {...usernameField} autoComplete="off" title="Letras y números, sin espacios, acentos ni ñ." placeholder="por ejemplo: karla.gamez" value={form.username} onChange={(event) => setForm({ ...form, username: event.target.value })} /></label>
          <label>Contraseña (mínimo 8 caracteres)<input required minLength={8} maxLength={72} autoComplete="new-password" spellCheck={false} value={form.password} onChange={(event) => setForm({ ...form, password: event.target.value })} /></label>
          {files && form.role && (
            <>
              <label>Sueldo mensual (RD$)<input required type="number" inputMode="decimal" min={1000} max={2000000} step="0.01" placeholder="Por ejemplo: 20000" value={form.salary} onChange={(event) => setForm({ ...form, salary: event.target.value })} /></label>
              <label>Empezó a trabajar<input required type="date" value={form.hired || storeToday()} onChange={(event) => setForm({ ...form, hired: event.target.value })} /></label>
              {ratesText(form.salary, form.remote)}
              {staff.isOwner && worksInStore(form.role) && workplace(form.remote, (hours) => setForm({ ...form, remote: hours }))}
            </>
          )}
          {worksInStore(form.role) && !form.remote && (
            <>
              <label>WhatsApp (para avisarle que se acaba su almuerzo)<input required type="tel" maxLength={20} placeholder="809-555-0000" value={form.whatsapp} onChange={(event) => setForm({ ...form, whatsapp: event.target.value })} /></label>
              {whatsappCode(form.whatsapp)}
            </>
          )}
          <p>Todo es obligatorio, menos la cédula.</p>
          {form.role && <p><strong>{staffRoleNames[form.role]}:</strong> {roleHints[form.role]}</p>}
          <div className="staff-form-buttons">
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Creando…" : "Crear empleado"}</button>
            <button className="staff-button is-light" type="button" onClick={() => { setFormOpen(false); setErrorMessage(""); }}>Volver</button>
          </div>
        </form>
      )}

      <section className="att-board team-board" aria-label="El equipo">
        <header><div><h2>El equipo de Winkel</h2><p><i aria-hidden="true" /> {employees.length === 1 ? "1 persona" : `${employees.length} personas`} con acceso al sistema</p></div></header>
        {!accounts && !errorMessage && <p className="att-note">Cargando…</p>}
        <ul className="att-totals">
          {roles.map((role) => <li key={role}><button type="button" data-tone={roleTones[role]} aria-pressed={only === role} className={employees.some((account) => account.role === role) ? undefined : "is-zero"} onClick={() => setOnly(only === role ? null : role)}><strong>{employees.filter((account) => account.role === role).length}</strong><span>{staffRoleNames[role]}</span></button></li>)}
        </ul>
        {only && <div className="att-report" data-tone={roleTones[only]} role="status"><h3>{staffRoleNames[only]}</h3><span /><button type="button" onClick={() => setOnly(null)}>Ver a todos</button></div>}
        <div className="att-people">
          {employees.filter((account) => !only || account.role === only).map(personCard)}
        </div>
      </section>

      <section className="staff-card">
        <h2>Cuentas de clientes</h2>
        <label className="staff-field">Para dar un puesto a alguien que ya tiene cuenta en la web, búscalo por nombre o correo<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <ul className="staff-list">
          {customers.map((account) => <li key={account.id}><span><strong>{account.full_name || "Sin nombre"}</strong><br />{account.email}</span>{roleSelect(account)}</li>)}
        </ul>
        {query.length >= 2 && customers.length === 0 && <p>No hay cuentas con ese nombre o correo.</p>}
      </section>

      {editing && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="edit-staff-title" autoComplete="off" onSubmit={saveEdit}>
            <h2 id="edit-staff-title">Editar empleado</h2>
            <label className="staff-field">Nombre completo<input {...fullName} autoFocus value={editing.full_name} onChange={(event) => setEditing({ ...editing, full_name: event.target.value })} /></label>
            {editing.is_owner
              ? <label className="staff-field">Correo para entrar<input required type="email" autoComplete="off" value={login} onChange={(event) => setLogin(event.target.value)} /></label>
              : <label className="staff-field">Usuario para entrar<input required {...usernameField} autoComplete="off" title="Letras y números, sin espacios, acentos ni ñ." placeholder="por ejemplo: karla.gamez" value={login} onChange={(event) => setLogin(event.target.value)} /></label>}
            {!editing.is_owner && !usernameOf(editing.email) && <p>Al guardar entrará con este usuario y ya no con {editing.email}.</p>}
            <label className="staff-field">Cédula (opcional)<input maxLength={30} value={editing.document ?? ""} onChange={(event) => setEditing({ ...editing, document: event.target.value })} /></label>
            {fileOf(editing) && editing.id !== staff.id && (
              <>
                <label className="staff-field">Sueldo mensual (RD$)<input required type="number" inputMode="decimal" min={1000} max={2000000} step="0.01" placeholder="Por ejemplo: 20000" value={salary} onChange={(event) => setSalary(event.target.value)} /></label>
                <label className="staff-field">Empezó a trabajar<input required type="date" value={hired} onChange={(event) => setHired(event.target.value)} /></label>
                {ratesText(salary, remote)}
                {staff.isOwner && worksInStore(editing.role) && workplace(remote, setRemote)}
              </>
            )}
            {fileOf(editing) && (
              <>
                <label className="staff-field">{clocksInNow(editing) ? "WhatsApp (para el aviso del almuerzo y su reporte de pago)" : "WhatsApp (para su reporte de pago)"}<input type="tel" maxLength={20} placeholder="809-555-0000" value={whatsapp} onChange={(event) => setWhatsapp(event.target.value)} /></label>
                {tenDigits(whatsapp) !== (whatsapps[editing.id] ?? "") || unconfirmed.includes(editing.id) ? whatsappCode(whatsapp, editing.id) : whatsapp && <p className="phone-check is-done" role="status">✓ WhatsApp confirmado</p>}
              </>
            )}
            <label className="staff-field">Contraseña nueva (vacía si no la cambias)<input minLength={8} maxLength={72} autoComplete="new-password" spellCheck={false} placeholder="Mínimo 8 caracteres" value={password} onChange={(event) => setPassword(event.target.value)} /></label>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons">
              <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
              <button className="staff-button is-light" type="button" onClick={() => { setEditing(null); setErrorMessage(""); }}>Volver</button>
            </div>
          </form>
        </div>
      )}

      {facing && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="face-title">
            <h2 id="face-title">Rostro de {facing.name}</h2>
            {faceResult ? (
              <div className={`punch-result ${faceResult.status === "saved" ? "is-good" : faceResult.status === "error" ? "is-bad" : ""}`} role="alert">
                <Image src={faceResult.photo} alt="" width={120} height={120} unoptimized />
                <strong>{faceResult.status === "saved" && "✓ "}{faceResult.text}</strong>
              </div>
            ) : agreed ? <FaceCamera onCapture={(capture) => void saveFace(capture)} /> : (
              <>
                {files?.employees.find((file) => file.id === facing.id)?.face_photo && <Image className="face-saved" src={files.employees.find((file) => file.id === facing.id)!.face_photo!} alt="Rostro registrado" width={110} height={110} unoptimized />}
                <p>{facing.name} debe estar frente a la cámara. Se guardan las medidas de su rostro y una foto pequeña, solo para marcar su asistencia, y puedes borrarlas cuando quieras.</p>
                <label className="payroll-check"><input type="checkbox" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} /> {facing.name} está de acuerdo</label>
              </>
            )}
            <div className="staff-form-buttons">
              {faceResult?.status === "error" && <button className="staff-button" type="button" onClick={() => setFaceResult(null)}>Intentar otra vez</button>}
              {faceResult?.status !== "saving" && <button className={`staff-button${faceResult?.status === "saved" ? "" : " is-light"}`} type="button" onClick={() => setFacing(null)}>{faceResult?.status === "saved" ? "Listo" : agreed ? "Volver" : "Ahora no"}</button>}
            </div>
          </div>
        </div>
      )}
    </>
  );
}
