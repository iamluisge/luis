"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { clock, clockField, dayStates, hoursText, missingDatabase, movePeriod, needsDatabase, periodStart, storeToday, type AttendanceDay, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { isStaffRole, staffRoleNames } from "@/lib/staff";

const errors: Record<string, string> = {
  OWN_ACCOUNT: "No puedes cambiar tus propias horas ni tu propio pago.",
  INVALID_HOURS: "Revisa las horas: la salida va después de la llegada, y el día no puede ser futuro.",
  PERIOD_PAID: "Esa quincena ya está pagada. Deshaz el pago para corregirla.",
  INVALID_SALARY: "Ponle primero el sueldo en Empleados.",
};
type Photos = { came: string | null; left: string | null };

export default function AdminPayroll() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const [starts, setStarts] = useState(() => periodStart(storeToday()));
  const [payroll, setPayroll] = useState<Payroll | null>(null);
  const [openId, setOpenId] = useState("");
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [photos, setPhotos] = useState<Photos | null>(null);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef(0);

  const load = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const request = ++lastRequest.current;
    const { data, error } = await supabase.rpc("admin_payroll", { p_starts: starts });
    if (request !== lastRequest.current) return;
    if (error) {
      console.error("No se pudo cargar la nómina.", error);
      return setErrorMessage(needsDatabase(error) ? missingDatabase : "No se pudo cargar la nómina. Recarga la página.");
    }
    setPayroll(data as Payroll);
  }, [isAdmin, starts, supabase]);

  useEffect(() => void load(), [load]);

  if (!isAdmin) return <p>Solo la administración puede ver la nómina.</p>;

  const person = payroll?.employees.find((employee) => employee.id === openId);
  const current = periodStart(storeToday());

  function move(step: 1 | -1) {
    setPayroll(null);
    setNotice("");
    setErrorMessage("");
    setStarts(movePeriod(starts, step));
  }

  async function send(name: string, values: Record<string, unknown>, done: string) {
    if (!supabase) return false;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc(name, values);
    setBusy(false);
    if (error) {
      const known = Object.keys(errors).find((code) => error.message.includes(code));
      if (!known) console.error("No se pudo guardar el cambio de nómina.", error);
      setErrorMessage(known ? errors[known] : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
    setNotice(done);
    await load();
    return true;
  }

  async function pay(employee: PayrollEmployee) {
    const early = !employee.paid_at && payroll!.today < payroll!.ends;
    if (!window.confirm(employee.paid_at
      ? `¿Deshacer el pago de ${employee.name}? La cuenta volverá a calcularse.`
      : `¿Marcar como pagados ${money(employee.pay!)} a ${employee.name}?${early ? " La quincena todavía no termina: los días que faltan contarán como trabajados." : ""}`)) return;
    await send("admin_pay_period", { p_account: employee.id, p_starts: starts, p_paid: !employee.paid_at }, employee.paid_at ? "Pago deshecho." : `Pago de ${employee.name} guardado.`);
  }

  async function openDay(next: AttendanceDay) {
    setDay(next);
    setPhotos(null);
    setErrorMessage("");
    if (!supabase || !person) return;
    const { data, error } = await supabase.rpc("admin_attendance_photos", { p_account: person.id, p_day: next.day });
    if (error) console.error("No se pudieron cargar las fotos de ese día.", error);
    else setPhotos(data as Photos | null);
  }

  async function saveDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!person || !day) return;
    const form = new FormData(event.currentTarget);
    const saved = await send("admin_set_attendance", {
      p_account: person.id, p_day: day.day, p_came: form.get("came") || null, p_left: form.get("left") || null, p_excused: form.get("excused") === "on", p_note: form.get("note"),
    }, "Día corregido.");
    if (saved) setDay(null);
  }

  const total = (payroll?.employees ?? []).reduce((sum, employee) => sum + (employee.pay ?? 0), 0);
  const lastDay = payroll ? Number(payroll.ends.slice(8)) : "";
  const title = `${Number(starts.slice(8))} al ${lastDay || (starts.endsWith("01") ? 15 : "fin")} de ${new Intl.DateTimeFormat("es", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${starts}T00:00:00Z`))}`;

  return (
    <>
      <div className="staff-heading"><h1>Pagos de nómina</h1></div>
      {notice && !person && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !person && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <div className="payroll-period">
          <button className="staff-button is-light" type="button" onClick={() => move(-1)}>Anterior</button>
          <h2>Quincena del {title}</h2>
          <button className="staff-button is-light" type="button" disabled={starts >= current} onClick={() => move(1)}>Siguiente</button>
        </div>
        {!payroll && !errorMessage && <p>Cargando…</p>}
        {payroll && payroll.employees.length === 0 && <p>No hay empleados de la tienda.</p>}
        {payroll && payroll.employees.length > 0 && (
          <div className="settlement-table payroll-table">
            <table>
              <thead><tr><th>Empleado</th><th>Trabajó</th><th>Tarde</th><th>Faltas</th><th>Sueldo</th><th>Descuento</th><th>A pagar</th><th /></tr></thead>
              <tbody>
                {payroll.employees.map((employee) => (
                  <tr key={employee.id}>
                    <td data-label="Empleado"><button className="payroll-name" type="button" onClick={() => { setOpenId(employee.id); setDay(null); setNotice(""); setErrorMessage(""); }}>{employee.name}</button><small>{isStaffRole(employee.role) ? staffRoleNames[employee.role] : "Sin acceso"}{employee.no_exit > 0 && ` · ${employee.no_exit} sin salida`}</small></td>
                    <td data-label="Trabajó">{hoursText(employee.worked)}</td>
                    <td data-label="Tarde">{employee.late ? hoursText(employee.late) : "—"}</td>
                    <td data-label="Faltas">{employee.absences || "—"}</td>
                    <td data-label="Sueldo">{employee.salary === null ? <Link href="/admin/empleados">Poner sueldo</Link> : money(employee.salary)}</td>
                    <td data-label="Descuento">{employee.discount ? money(employee.discount) : "—"}</td>
                    <td data-label="A pagar"><strong>{employee.pay === null ? "—" : money(employee.pay)}</strong></td>
                    <td data-label="Estado">{employee.salary !== null && employee.id !== staff.id && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void pay(employee)}>{employee.paid_at ? "Pagado ✓" : "Marcar pagado"}</button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td data-label="">Total</td><td /><td /><td /><td /><td /><td data-label="A pagar">{money(total)}</td><td /></tr></tfoot>
            </table>
          </div>
        )}
        <p>Se descuentan las faltas y las tardanzas de más de {payroll?.settings.grace ?? 10} minutos. Las horas extra se muestran, pero no se pagan solas. No incluye TSS ni otras deducciones.</p>
      </section>

      {person && payroll && (
        <div className="staff-dialog">
          <div className="payroll-detail" role="dialog" aria-modal="true" aria-labelledby="payroll-person">
            <h2 id="payroll-person">{person.name}</h2>
            {notice && <p role="status">{notice}</p>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            {day ? (
              <form key={day.day} onSubmit={saveDay}>
                <h3>{longDay(day.day)}</h3>
                {(photos?.came || photos?.left || person.face_photo) && (
                  <div className="payroll-photos">
                    {person.face_photo && <figure><Image src={person.face_photo} alt="" width={110} height={110} unoptimized /><figcaption>Registrada</figcaption></figure>}
                    {photos?.came && <figure><Image src={photos.came} alt="" width={110} height={110} unoptimized /><figcaption>Al llegar</figcaption></figure>}
                    {photos?.left && <figure><Image src={photos.left} alt="" width={110} height={110} unoptimized /><figcaption>Al salir</figcaption></figure>}
                  </div>
                )}
                <label className="staff-field">Llegó<input type="time" name="came" defaultValue={clockField(day.came_at)} /></label>
                <label className="staff-field">Salió<input type="time" name="left" defaultValue={clockField(day.left_at)} /></label>
                <label className="payroll-check"><input type="checkbox" name="excused" defaultChecked={day.state === "excused"} /> Justificado: se le paga el día completo</label>
                <label className="staff-field">Nota (opcional)<input name="note" maxLength={200} defaultValue={day.state === "closed" ? "" : day.note ?? ""} /></label>
                <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button><button className="staff-button is-light" type="button" onClick={() => { setDay(null); setErrorMessage(""); }}>Volver</button></div>
              </form>
            ) : (
              <>
                {person.salary !== null && <p>Quincena {money(person.salary)} · Mes {money(person.monthly!)} · Día {money(person.day_rate!)} · Hora {money(person.hour_rate!)}</p>}
                {person.paid_at && <p>Pagado el {shortDate(person.paid_at)}.</p>}
                {person.extra > 0 && <p>Horas extra: {hoursText(person.extra)}.</p>}
                <ul className="staff-list">
                  {person.days.filter((item) => item.state !== "not_hired" && item.day <= payroll.today).map((item) => (
                    <li key={item.day}>
                      <span><strong>{longDay(item.day)}</strong><small>{item.came_at ? `${clock(item.came_at)} a ${item.left_at ? clock(item.left_at) : "—"} · ` : ""}{dayStates[item.state]}{item.worked > 0 && ` · ${hoursText(item.worked)}`}{item.edited && " · Corregido"}{item.note && ` · ${item.note}`}</small>{item.missing > 0 && <small className="order-due">Se descuentan {hoursText(item.missing)}</small>}</span>
                      {!person.paid_at && person.id !== staff.id && item.day <= payroll.today && <span className="staff-row-buttons"><button type="button" onClick={() => void openDay(item)}>Corregir</button></span>}
                    </li>
                  ))}
                </ul>
                <button className="staff-button is-light" type="button" onClick={() => { setOpenId(""); setNotice(""); setErrorMessage(""); }}>Cerrar</button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
