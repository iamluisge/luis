"use client";

import Image from "next/image";
import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import StaffDebts, { type StaffDebt } from "@/components/staff-debts";
import { clockField, dayStates, faultsText, hoursText, marksText, missingDatabase, movePeriod, needsDatabase, periodStart, storeToday, type AttendanceDay, dayMarks, type DayMark, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { isStaffRole, staffRoleNames } from "@/lib/staff";

const errors: Record<string, string> = {
  OWN_ACCOUNT: "No puedes cambiar tus propias horas ni tu propio pago.",
  INVALID_HOURS: "Revisa las horas: cada registro va después del anterior, y el día no puede ser futuro.",
  PERIOD_PAID: "Esa quincena ya está pagada. Deshaz el pago para corregirla.",
  INVALID_SALARY: "Ponle primero el sueldo en Empleados.",
};
type Photos = Partial<Record<DayMark, string | null>>;

export default function AdminPayroll() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const [starts, setStarts] = useState(() => periodStart(storeToday()));
  const [payroll, setPayroll] = useState<Payroll | null>(null);
  /** Lo que deben los empleados. Falta hasta instalar 20261230060000_staff_debts.sql. */
  const [debts, setDebts] = useState<{ starts: string; list: StaffDebt[] } | null>(null);
  const [openId, setOpenId] = useState("");
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [photos, setPhotos] = useState<Photos | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef(0);

  const load = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const request = ++lastRequest.current;
    const [{ data, error }, owed] = await Promise.all([supabase.rpc("admin_payroll", { p_starts: starts }), supabase.rpc("admin_staff_debts", { p_starts: starts })]);
    if (request !== lastRequest.current) return;
    if (error) {
      console.error("No se pudo cargar la nómina.", error);
      return setErrorMessage(needsDatabase(error) ? missingDatabase : "No se pudo cargar la nómina. Recarga la página.");
    }
    // Sin las deudas, "A pagar" saldría sin el abono descontado: se avisa.
    if (owed.error) {
      console.error("No se pudieron cargar las deudas de los empleados.", owed.error);
      setErrorMessage(needsDatabase(owed.error) ? "Falta un paso: ejecuta en Supabase el código de deudas de empleados." : "No se pudieron cargar las deudas de los empleados. Recarga la página antes de pagar.");
    }
    setDebts(owed.error ? null : { starts, list: owed.data as StaffDebt[] });
    setPayroll(data as Payroll);
  }, [isAdmin, starts, supabase]);

  useEffect(() => void load(), [load]);

  if (!isAdmin) return <p>Solo la administración puede ver la nómina.</p>;

  const person = payroll?.employees.find((employee) => employee.id === openId);
  const current = periodStart(storeToday());
  /** Lo que se le descuenta de su deuda en esta quincena. */
  const abono = (employee: PayrollEmployee) => debts?.starts === starts ? debts.list.find(({ id }) => id === employee.id)?.from_payroll ?? 0 : 0;
  const net = (employee: PayrollEmployee) => (employee.pay ?? 0) - abono(employee);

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
      : `¿Marcar como pagados ${money(net(employee))} a ${employee.name}?${abono(employee) > 0 ? ` Ya van descontados ${money(abono(employee))} de su deuda.` : ""}${early ? " La quincena todavía no termina: los días que faltan contarán como trabajados." : ""}`)) return;
    await send("admin_pay_period", { p_account: employee.id, p_starts: starts, p_paid: !employee.paid_at }, employee.paid_at ? "Pago deshecho." : `Pago de ${employee.name} guardado.`);
  }

  async function openDay(next: AttendanceDay) {
    setDay(next);
    setPhotos(null);
    setSignature(null);
    setErrorMessage("");
    if (!supabase || !person) return;
    if (person.remote_days?.includes(next.day)) {
      const { data, error } = await supabase.rpc("remote_day_signature", { p_account: person.id, p_day: next.day });
      if (error) console.error("No se pudo cargar la firma de ese día.", error);
      else setSignature(data as string | null);
      return;
    }
    const { data, error } = await supabase.rpc("admin_attendance_photos", { p_account: person.id, p_day: next.day });
    if (error) console.error("No se pudieron cargar las fotos de ese día.", error);
    else setPhotos(data as Photos | null);
  }

  async function saveDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!person || !day) return;
    const form = new FormData(event.currentTarget);
    const saved = await send("admin_set_attendance", {
      p_account: person.id, p_day: day.day, p_came: form.get("came") || null, p_lunch_out: form.get("lunch_out") || null, p_lunch_in: form.get("lunch_in") || null, p_left: form.get("left") || null, p_excused: noMarks ? form.get("missed") !== "on" : form.get("excused") === "on", p_note: form.get("note"),
    }, "Día corregido.");
    if (saved) setDay(null);
  }

  const fromHome = Boolean(day && person?.remote_days?.includes(day.day));
  /** El delivery no marca: solo se le pone si faltó. */
  const noMarks = person?.role === "delivery" && !day?.came_at;
  const total = (payroll?.employees ?? []).reduce((sum, employee) => sum + net(employee), 0);
  const lastDay = payroll ? Number(payroll.ends.slice(8)) : "";
  const title = `${Number(starts.slice(8))} al ${lastDay || (starts.endsWith("01") ? 15 : "fin")} de ${new Intl.DateTimeFormat("es", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${starts}T00:00:00Z`))}`;

  return (
    <>
      <div className="staff-heading"><h1>Pagos de nómina</h1></div>
      {notice && !person && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !person && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {debts && payroll && debts.starts === starts && <StaffDebts debts={debts.list} employees={payroll.employees} starts={starts} title={title} onChange={load} />}
      <section className="staff-card">
        <div className="payroll-period">
          <button className="staff-button is-light" type="button" onClick={() => move(-1)}>Anterior</button>
          <h2>Quincena del {title}</h2>
          <button className="staff-button is-light" type="button" disabled={starts >= current} onClick={() => move(1)}>Siguiente</button>
        </div>
        {!payroll && !errorMessage && <p>Cargando…</p>}
        {payroll && payroll.employees.length === 0 && <p>No hay empleados.</p>}
        {payroll && payroll.employees.length > 0 && (
          <div className="settlement-table payroll-table">
            <table>
              <thead><tr><th>Empleado</th><th>Trabajó</th><th>Faltas</th><th>Le faltó</th><th>Extra</th><th>Sueldo</th><th>Descuento</th><th>A pagar</th><th /></tr></thead>
              <tbody>
                {payroll.employees.map((employee) => (
                  <tr key={employee.id}>
                    <td data-label="Empleado"><button className="payroll-name" type="button" onClick={() => { setOpenId(employee.id); setDay(null); setNotice(""); setErrorMessage(""); }}>{employee.name}</button><small>{isStaffRole(employee.role) ? staffRoleNames[employee.role] : "Sin acceso"}{employee.remote ? ` · Remoto, ${hoursText(employee.remote)} al día` : ""}{employee.no_exit > 0 && ` · ${employee.no_exit} sin salida`}</small></td>
                    <td data-label="Trabajó">{hoursText(employee.worked)}</td>
                    <td data-label="Faltas">{employee.absences || "—"}</td>
                    <td data-label="Le faltó">{employee.missing ? hoursText(employee.missing) : "—"}{employee.covered > 0 && <small>{employee.owed > 0 ? `repuso ${hoursText(employee.covered)}` : "cumplidas ✓"}</small>}</td>
                    <td data-label="Extra">{employee.extra ? hoursText(employee.extra) : "—"}</td>
                    <td data-label="Sueldo">{employee.salary === null ? <Link href="/admin/empleados">Poner sueldo</Link> : money(employee.salary)}</td>
                    <td data-label="Descuento">{employee.discount ? money(employee.discount) : "—"}</td>
                    <td data-label="A pagar"><strong className={net(employee) < 0 ? "order-due" : undefined}>{employee.pay === null ? "—" : money(net(employee))}</strong>{abono(employee) > 0 && <small className="order-due">Abono − {money(abono(employee))}</small>}</td>
                    <td data-label="Estado">{employee.salary !== null && employee.id !== staff.id && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void pay(employee)}>{employee.paid_at ? "Pagado ✓" : "Marcar pagado"}</button>}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot><tr><td data-label="">Total</td><td /><td /><td /><td /><td /><td /><td data-label="A pagar">{money(total)}</td><td /></tr></tfoot>
            </table>
          </div>
        )}
        <p>Cuentan como faltantes las faltas, llegar más de {payroll?.settings.grace ?? 10} minutos tarde, pasarse del almuerzo y salir antes. A los remotos, lo que no completen de su día. Los delivery no marcan: cobran la quincena completa, menos los días en que pongas que faltaron. Las horas extra de la misma quincena las reponen; las que sobran se muestran, pero no se pagan solas. No incluye TSS ni otras deducciones.</p>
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
                {fromHome && <p>Trabajó en remoto {hoursText(day.worked)}{day.missing > 0 && ` y le faltaron ${hoursText(day.missing)}`}. {signature ? "Firmó que vio el aviso:" : day.missing > 0 && "Todavía no ha firmado el aviso."}</p>}
                {fromHome && signature && <Image className="idle-signature" src={signature} alt={`Firma de ${person.name}`} width={800} height={360} unoptimized />}
                {!fromHome && (person.face_photo || Object.values(photos ?? {}).some(Boolean)) && (
                  <div className="payroll-photos">
                    {person.face_photo && <figure><Image src={person.face_photo} alt="" width={110} height={110} unoptimized /><figcaption>Registrada</figcaption></figure>}
                    {(Object.keys(dayMarks) as DayMark[]).map((mark) => photos?.[mark] && <figure key={mark}><Image src={photos[mark]} alt="" width={110} height={110} unoptimized /><figcaption>{dayMarks[mark]}</figcaption></figure>)}
                  </div>
                )}
                {!fromHome && !noMarks && <div className="payroll-times">
                  {(Object.keys(dayMarks) as DayMark[]).map((mark) => <label className="staff-field" key={mark}>{dayMarks[mark]}<input type="time" name={mark} defaultValue={clockField(day[`${mark}_at`])} /></label>)}
                </div>}
                {noMarks
                  ? <label className="payroll-check"><input type="checkbox" name="missed" defaultChecked={day.state === "absent"} /> Faltó: se le descuenta el día</label>
                  : <label className="payroll-check"><input type="checkbox" name="excused" defaultChecked={day.state === "excused"} /> Justificado: se le paga el día completo</label>}
                <label className="staff-field">Nota (opcional)<input name="note" maxLength={200} defaultValue={day.state === "closed" ? "" : day.note ?? ""} /></label>
                <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button><button className="staff-button is-light" type="button" onClick={() => { setDay(null); setErrorMessage(""); }}>Volver</button></div>
              </form>
            ) : (
              <>
                {person.salary !== null && <p>Quincena {money(person.salary)} · Mes {money(person.monthly!)} · Día {money(person.day_rate!)} · Hora {money(person.hour_rate!)}</p>}
                {abono(person) > 0 && <p>En esta quincena abona <strong>{money(abono(person))}</strong> a su deuda: cobra <strong>{money(net(person))}</strong>.</p>}
                {person.paid_at && <p>Pagado el {shortDate(person.paid_at)}.</p>}
                {(person.missing > 0 || person.extra > 0) && <p>Le faltaron {hoursText(person.missing)} · Hizo {hoursText(person.extra)} extra.{Boolean(person.idle) && ` Sin actividad en el sistema: ${hoursText(person.idle!)}.`}{person.covered > 0 && person.owed === 0 && <strong> Las horas que debía ya están cumplidas ✓</strong>}{person.covered > 0 && person.owed > 0 && ` Repuso ${hoursText(person.covered)}; debe ${hoursText(person.owed)}.`}{person.extra_left > 0 && ` Le sobran ${hoursText(person.extra_left)} extra.`}</p>}
                <ul className="staff-list">
                  {person.days.filter((item) => item.state !== "not_hired" && item.day <= payroll.today).map((item) => (
                    <li key={item.day}>
                      <span><strong>{longDay(item.day)}</strong><small>{person.remote_days?.includes(item.day) ? "Remoto · " : item.came_at ? `${marksText(item)} · ` : ""}{person.role === "delivery" && item.state === "untracked" ? "Día pagado" : dayStates[item.state]}{item.worked > 0 && ` · ${hoursText(item.worked)}`}{item.edited && " · Corregido"}{item.note && ` · ${item.note}`}</small>{item.missing > 0 && <small className="order-due">Le faltaron {hoursText(item.missing)}{faultsText(item) && `: ${faultsText(item).toLocaleLowerCase("es")}`}</small>}{item.extra > 0 && item.state !== "extra" && <small className="is-extra">Hizo {hoursText(item.extra)} extra</small>}</span>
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
