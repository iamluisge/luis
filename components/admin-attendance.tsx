"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import AttendanceToday from "@/components/attendance-today";
import IdleList from "@/components/idle-list";
import StaffErrands from "@/components/staff-errands";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { clock, dayStates, faultsText, hoursText, marksText, missingDatabase, needsDatabase, periodStart, storeToday, type AttendanceDay, type Payroll, type StoreNetwork } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { shortDate } from "@/lib/orders";
import { deviceId, prepareDevice } from "@/lib/store-device";
import { keep, recall } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Device = { id: string; name: string; added_at: string };
type Mine = { works: boolean; remote?: number | null; has_face: boolean; opens: string; closes: string; days: AttendanceDay[] };

export default function AdminAttendance() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [mine, setMine] = useState<Mine | null>(() => recall<Mine>(staff.id, "asistencia") ?? null);
  const [payroll, setPayroll] = useState<Payroll | null>(() => recall<Payroll>(staff.id, "nómina") ?? null);
  const [devices, setDevices] = useState(() => recall<Device[]>(staff.id, "computadoras") ?? []);
  const [here, setHere] = useState(() => recall<string>(staff.id, "este equipo") ?? "");
  const [network, setNetwork] = useState<StoreNetwork | null>(() => recall<StoreNetwork>(staff.id, "red") ?? null);
  const [shorter, setShorter] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const device = await deviceId().catch((error) => { console.warn("No se pudo leer la llave de esta computadora.", error); return ""; });
    const [own, all, allowed, answer] = await Promise.all([
      supabase.rpc("my_attendance"),
      isAdmin ? supabase.rpc("admin_payroll", { p_starts: periodStart(storeToday()) }) : null,
      staff.isOwner ? supabase.rpc("owner_devices") : null,
      fetch("/api/attendance", { cache: "no-store" }).then((response) => response.json()).catch(() => null) as Promise<{ network?: StoreNetwork } | null>,
    ]);
    const error = own.error ?? all?.error ?? allowed?.error;
    if (error) {
      reportBackground("No se pudo cargar la asistencia.", error);
      return setErrorMessage(needsDatabase(error) ? missingDatabase : "No se pudo cargar la asistencia. Recarga la página.");
    }
    setHere(device);
    setNetwork(answer?.network ?? null);
    setDevices((allowed?.data ?? []) as Device[]);
    setMine(own.data as Mine);
    setPayroll(all ? all.data as Payroll : null);
    keep(staff.id, "asistencia", own.data);
    keep(staff.id, "este equipo", device);
    keep(staff.id, "red", answer?.network);
    keep(staff.id, "nómina", all?.data ?? undefined);
    keep(staff.id, "computadoras", allowed?.data ?? []);
  }, [isAdmin, staff.id, staff.isOwner, supabase]);

  useEffect(() => void load(), [load]);
  useLive(["staff"], load, { on: !busy, gap: 5 });
  // Lo de hoy se pone al día solo, cada minuto y al volver a la pestaña.
  useEffect(() => {
    if (!supabase || !isAdmin) return;
    const refresh = async () => {
      if (document.hidden) return;
      const { data, error } = await supabase.rpc("admin_payroll", { p_starts: periodStart(storeToday()) });
      // Sin conexión un momento: queda lo que había, y al minuto se intenta otra vez.
      if (error) return console.warn("No se pudo poner al día la asistencia.", error);
      setPayroll(data as Payroll);
    };
    const timer = window.setInterval(() => void refresh(), 60_000);
    const back = () => void refresh();
    document.addEventListener("visibilitychange", back);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", back); };
  }, [isAdmin, supabase]);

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

  async function saveNetwork() {
    if (!supabase || !await askConfirm({ title: "¿Usar el Wi-Fi al que estás conectado ahora?", text: "Desde ese momento solo se podrá marcar asistencia con él.", confirm: "Usar este Wi-Fi" })) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/attendance", { method: "PUT", headers: { Authorization: `Bearer ${data.session?.access_token}` } });
      const answer = await response.json().catch(() => null) as { error?: string } | null;
      if (response.ok) {
        setNetwork("store");
        setNotice("Listo: la asistencia solo se puede marcar con este Wi-Fi.");
      } else setErrorMessage(answer?.error ?? "No se pudo guardar el Wi-Fi. Inténtalo otra vez.");
    } catch (error) {
      console.error("No se pudo guardar el Wi-Fi de la tienda.", error);
      setErrorMessage("No hay conexión. Inténtalo otra vez.");
    }
    setBusy(false);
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

  return (
    <>
      <div className="staff-heading"><h1>{mine?.remote ? "Mi tiempo de trabajo" : "Asistencia"}</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!mine && !errorMessage && <p>Cargando…</p>}

      {payroll && <AttendanceToday payroll={payroll} />}

      <div className="att-tab">
      {mine?.works && mine.remote && (
        <section className="staff-card">
          <h2>Trabajas en remoto: {hoursText(mine.remote)} al día</h2>
          <p>No tienes que marcar. Tu tiempo se cuenta solo, desde que entras con tu usuario y mientras trabajas en el sistema, a la hora que quieras, de lunes a viernes. Lo que no completes en el día se descuenta, y al otro día lo firmas al entrar.</p>
        </section>
      )}
      {mine?.works && !mine.remote && (
        <section className="staff-card">
          <a className="staff-button" href="/marcar">Registrar mi asistencia</a>
          {network === "other" && <p className="voucher-warning">Ahora no estás en el Wi-Fi de la tienda. Conéctate a él para poder marcar.</p>}
          <p>Son cuatro registros al día: llegada, salida a almorzar, regreso del almuerzo y salida.</p>
          {!mine.has_face && <p className="voucher-warning">Tu rostro todavía no está registrado. Lo registra el administrador principal en Empleados.</p>}
        </section>
      )}

      {isAdmin && mine && <StaffErrands />}

      {staff.isOwner && mine && (
        <section className="staff-card">
          <header><h2>Wi-Fi de la tienda</h2></header>
          {network === "store" && <p>✓ Estás en el Wi-Fi de la tienda. La asistencia solo se puede marcar con él, también desde sus repetidores.</p>}
          {network === "other" && <p className="voucher-warning">El Wi-Fi que usas ahora no es el que está guardado: aquí no se puede marcar. Si estás en la tienda, la compañía de internet cambió la dirección: guárdalo otra vez.</p>}
          {network === "unset" && <p className="voucher-warning">Todavía no has guardado el Wi-Fi de la tienda, y nadie puede marcar. Conéctate a él y pulsa el botón.</p>}
          {network && network !== "store" && <button className="staff-button" type="button" disabled={busy} onClick={() => void saveNetwork()}>Usar el Wi-Fi al que estoy conectado</button>}
        </section>
      )}

      {staff.isOwner && mine && (
        <section className="staff-card">
          <header><h2>Computadora para que marquen todos</h2>{authorized && <a className="staff-button" href="/marcar" target="_blank">Abrir la pestaña para marcar</a>}</header>
          <p>Cada empleado marca desde su propio usuario. Si también quieres una computadora donde marquen todos sin entrar con su cuenta, autorízala aquí: solo tú decides cuáles.</p>
          <ul className="staff-list">{devices.map((device) => <li key={device.id}><span><strong>{device.name}{device.id === here && " (este)"}</strong><small>Autorizado el {shortDate(device.added_at)}</small></span><span className="staff-row-buttons"><button type="button" disabled={busy} onClick={async () => { if (await askConfirm({ kind: "undo", title: `¿Quitar ${device.name}?`, text: "Ya no se podrá marcar ahí.", confirm: "Quitar" })) void save("owner_remove_device", { p_id: device.id }, `${device.name} ya no sirve para marcar.`); }}>Quitar</button></span></li>)}</ul>
          {!authorized && (
            <form className="attendance-closed" onSubmit={(event) => void authorize(event)}>
              <label className="staff-field">Nombre de este dispositivo<input required name="name" minLength={2} maxLength={60} placeholder="por ejemplo: Computadora de la tienda" /></label>
              <button className="staff-button" type="submit" disabled={busy}>Autorizar este dispositivo</button>
            </form>
          )}
          <p>Para autorizar otro, entra desde él con tu usuario y abre esta misma pantalla.</p>
        </section>
      )}

      {mine?.works && (
        <section className="staff-card">
          <h2>Mis últimos días</h2>
          {!mine.remote && <p>Horario: {mine.opens} a {mine.closes}, de lunes a viernes.</p>}
          <ul className="staff-list">
            {mine.days.map((day) => <li key={day.day}><span><strong>{longDay(day.day)}</strong><small>{[marksText(day), day.note].filter(Boolean).join(" · ")}</small>{faultsText(day) && <small className="order-due">{faultsText(day)}</small>}</span><span>{dayStates[day.state]}{day.worked > 0 && ` · ${hoursText(day.worked)}`}{day.missing > 0 && mine.remote && <small className="order-due">Faltó {hoursText(day.missing)}</small>}</span></li>)}
            {mine.days.length === 0 && <li>Todavía no hay días registrados.</li>}
          </ul>
        </section>
      )}

      {mine && (staff.isOwner || mine.works) && <IdleList isOwner={staff.isOwner} remote={Boolean(mine.remote)} />}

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
      </div>
    </>
  );
}
