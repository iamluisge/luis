"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { clock, dayStates, faultsText, hoursText, marksText, missingDatabase, needsDatabase, periodStart, storeToday, type AttendanceDay, type Payroll } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { shortDate } from "@/lib/orders";
import { deviceId, prepareDevice } from "@/lib/store-device";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Device = { id: string; name: string; added_at: string };
type Mine = { works: boolean; has_face: boolean; opens: string; closes: string; days: AttendanceDay[] };

export default function AdminAttendance() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [mine, setMine] = useState<Mine | null>(null);
  const [payroll, setPayroll] = useState<Payroll | null>(null);
  const [devices, setDevices] = useState<Device[]>([]);
  const [here, setHere] = useState("");
  const [allowedHere, setAllowedHere] = useState(false);
  const [shorter, setShorter] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const device = await deviceId().catch((error) => { console.warn("No se pudo leer la llave de esta computadora.", error); return ""; });
    const [own, all, allowed] = await Promise.all([
      supabase.rpc("my_attendance"),
      isAdmin ? supabase.rpc("admin_payroll", { p_starts: periodStart(storeToday()) }) : null,
      staff.isOwner ? supabase.rpc("owner_devices") : null,
    ]);
    const error = own.error ?? all?.error ?? allowed?.error;
    if (error) {
      console.error("No se pudo cargar la asistencia.", error);
      return setErrorMessage(needsDatabase(error) ? missingDatabase : "No se pudo cargar la asistencia. Recarga la página.");
    }
    setHere(device);
    if (device) {
      const answer = await fetch(`/api/attendance?device=${encodeURIComponent(device)}`, { cache: "no-store" }).then((response) => response.json()).catch(() => null) as { name?: string | null } | null;
      setAllowedHere(Boolean(answer?.name));
    }
    setDevices((allowed?.data ?? []) as Device[]);
    setMine(own.data as Mine);
    setPayroll(all ? all.data as Payroll : null);
  }, [isAdmin, staff.isOwner, supabase]);

  useEffect(() => void load(), [load]);

  if (staff.role === "delivery") return <p>La asistencia es solo para el personal de la tienda.</p>;

  async function save(name: string, values: Record<string, unknown>, done: string) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc(name, values);
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar el cambio de asistencia.", error);
      return setErrorMessage(error.code === "23514" || error.message.includes("INVALID_HOURS") ? "Revisa las horas: la de cierre va después de la de apertura." : "No se pudo guardar. Inténtalo otra vez.");
    }
    setNotice(done);
    await load();
  }

  async function authorize(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = new FormData(event.currentTarget).get("name");
    try {
      await save("owner_add_device", { p_key: await prepareDevice(), p_name: name }, "Listo: ya se puede marcar en este dispositivo.");
    } catch (error) {
      console.error("No se pudo preparar este dispositivo.", error);
      setErrorMessage("No se pudo autorizar. No uses una ventana de incógnito e inténtalo otra vez.");
    }
  }

  function saveSchedule(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = new FormData(event.currentTarget);
    void save("admin_set_schedule", { p_opens: form.get("opens"), p_closes: form.get("closes"), p_lunch: Number(form.get("lunch")), p_grace: Number(form.get("grace")) }, "Horario guardado.");
  }

  function saveClosed(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const target = event.currentTarget;
    const form = new FormData(target);
    void save("admin_set_closed_day", { p_day: form.get("day"), p_note: form.get("note"), p_closes: form.get("closes") || null }, "Día guardado: no contará como falta.").then(() => { target.reset(); setShorter(false); });
  }

  const authorized = devices.some((device) => device.id === here);
  const today = payroll?.employees.map((person) => ({ person, mark: person.days.find((day) => day.day === payroll.today) })) ?? [];

  return (
    <>
      <div className="staff-heading"><h1>Asistencia</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!mine && !errorMessage && <p>Cargando…</p>}

      {mine?.works && (
        <section className="staff-card">
          {allowedHere ? <a className="staff-button" href="/marcar" target="_blank">Registrar mi asistencia</a> : <p>Tu asistencia se registra con tu rostro, en el dispositivo que autorizó el administrador principal. Este no está autorizado.</p>}
          <p>Son cuatro registros al día: llegada, salida a almorzar, regreso del almuerzo y salida.</p>
          {!mine.has_face && <p className="voucher-warning">Tu rostro todavía no está registrado. Lo registra el administrador principal en Empleados.</p>}
        </section>
      )}

      {staff.isOwner && mine && (
        <section className="staff-card">
          <header><h2>Dónde se puede marcar</h2>{authorized && <a className="staff-button" href="/marcar" target="_blank">Abrir la pestaña para marcar</a>}</header>
          {!authorized && <p className="voucher-warning">Este dispositivo todavía no está autorizado. Ponle un nombre abajo y autorízalo: ahí sale el botón para que los empleados registren su asistencia.</p>}
          <p>Solo tú decides en qué dispositivos. La pestaña para marcar funciona aunque cierres tu cuenta.</p>
          <ul className="staff-list">{devices.map((device) => <li key={device.id}><span><strong>{device.name}{device.id === here && " (este)"}</strong><small>Autorizado el {shortDate(device.added_at)}</small></span><span className="staff-row-buttons"><button type="button" disabled={busy} onClick={() => { if (window.confirm(`¿Quitar ${device.name}? Ya no se podrá marcar ahí.`)) void save("owner_remove_device", { p_id: device.id }, `${device.name} ya no sirve para marcar.`); }}>Quitar</button></span></li>)}</ul>
          {!authorized && (
            <form className="attendance-closed" onSubmit={(event) => void authorize(event)}>
              <label className="staff-field">Nombre de este dispositivo<input required name="name" minLength={2} maxLength={60} placeholder="por ejemplo: Computadora de la tienda" /></label>
              <button className="staff-button" type="submit" disabled={busy}>Autorizar este dispositivo</button>
            </form>
          )}
          <p>Para autorizar otro, entra desde él con tu usuario y abre esta misma pantalla.</p>
        </section>
      )}

      {payroll && (
        <section className="staff-card">
          <header><h2>Hoy, {longDay(payroll.today)}</h2><Link href="/admin/nomina">Ver nómina</Link></header>
          <ul className="staff-list">
            {today.map(({ person, mark: day }) => (
              <li key={person.id}>
                <span><strong>{person.name}</strong><small>{!person.has_face ? "Falta registrar su rostro en Empleados" : day ? marksText(day) : ""}</small>{day && faultsText(day) && <small className="order-due">{faultsText(day)}</small>}</span>
                <span>{day ? dayStates[day.state] : "Hoy no se trabaja"}</span>
              </li>
            ))}
            {today.length === 0 && <li>No hay empleados de la tienda.</li>}
          </ul>
        </section>
      )}

      {mine?.works && (
        <section className="staff-card">
          <h2>Mis últimos días</h2>
          <p>Horario: {mine.opens} a {mine.closes}, de lunes a viernes.</p>
          <ul className="staff-list">
            {mine.days.map((day) => <li key={day.day}><span><strong>{longDay(day.day)}</strong><small>{marksText(day) || day.note}</small>{faultsText(day) && <small className="order-due">{faultsText(day)}</small>}</span><span>{dayStates[day.state]}{day.worked > 0 && ` · ${hoursText(day.worked)}`}</span></li>)}
            {mine.days.length === 0 && <li>Todavía no hay días registrados.</li>}
          </ul>
        </section>
      )}

      {staff.isOwner && payroll && mine && (
        <>
          <form className="staff-card staff-form" key={JSON.stringify(payroll.settings)} onSubmit={saveSchedule}>
            <h2>Horario de lunes a viernes</h2>
            <label>Entrada<input required type="time" name="opens" defaultValue={payroll.settings.opens} /></label>
            <label>Salida<input required type="time" name="closes" defaultValue={payroll.settings.closes} /></label>
            <label>Minutos de almuerzo<input required type="number" name="lunch" min={0} max={240} defaultValue={payroll.settings.lunch} /></label>
            <label>Minutos de tolerancia<input required type="number" name="grace" min={0} max={60} defaultValue={payroll.settings.grace} /></label>
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Guardar horario</button></div>
          </form>
          <section className="staff-card">
            <h2>Feriados y días que se sale más temprano</h2>
            <p>Esos días no cuentan como falta y se pagan completos.</p>
            <form className="attendance-closed" onSubmit={saveClosed}>
              <label className="staff-field">Día<input required type="date" name="day" /></label>
              <label className="staff-field">Motivo<input required name="note" minLength={2} maxLength={80} placeholder="por ejemplo: Año Nuevo" /></label>
              <label className="staff-field">Ese día<select value={shorter ? "early" : "closed"} onChange={(event) => setShorter(event.target.value === "early")}><option value="closed">No se trabaja</option><option value="early">Se sale más temprano</option></select></label>
              {shorter && <label className="staff-field">Hora de salida<input required type="time" name="closes" /></label>}
              <button className="staff-button" type="submit" disabled={busy}>Agregar</button>
            </form>
            <ul className="staff-list">{payroll.closed.map((day) => <li key={day.day}><span><strong>{longDay(day.day)}</strong><small>{day.note} · {day.closes ? `se sale a las ${clock(`${day.day}T${day.closes}-04:00`)}` : "no se trabaja"}</small></span><span className="staff-row-buttons"><button type="button" disabled={busy} onClick={() => void save("admin_set_closed_day", { p_day: day.day, p_note: "", p_closes: null }, "Día quitado.")}>Quitar</button></span></li>)}</ul>
          </section>
        </>
      )}

    </>
  );
}
