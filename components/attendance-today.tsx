"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { clock, dayStates, hoursText, type AttendanceDay, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Tone = "green" | "red" | "amber" | "violet" | "cyan" | "blue" | "gray" | "pink";
type Step = { key: string; title: string; time: string; note?: string; tone: Tone; /** Ya lo marcó. */ done: boolean; alert?: boolean; /** De 0 a 1: cuánto lleva del almuerzo. */ progress?: number };
type Card = { person: PayrollEmployee; day?: AttendanceDay; group: "working" | "lunch" | "late" | "missing" | "left" | "away" | "offline" | "other"; label: string; tone: Tone; steps: Step[]; arrivedLate: boolean; /** Lo que hace lejos de la computadora. */ errand?: string };

/** Quién tiene la sesión abierta ahora, y lo que hace quien está fuera de la computadora. */
type Online = { online: string[]; errands: Record<string, string> };

const icons: Record<string, string> = {
  came: "M10 17l5-5-5-5M15 12H3M13 4h6a1 1 0 0 1 1 1v14a1 1 0 0 1-1 1h-6",
  out: "M7 3v8M4 3v5a3 3 0 0 0 6 0V3M7 11v10M17 3c-2 1-3 4-3 7v3h3v8",
  in: "M4 12a8 8 0 1 0 2.5-5.8M4 4v5h5",
  left: "M14 17l5-5-5-5M19 12H8M11 4H5a1 1 0 0 0-1 1v14a1 1 0 0 0 1 1h6",
};
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();
const iso = (time: number) => new Date(time).toISOString();

/** Los cuatro registros de hoy, cada uno con su color y lo que falta por marcar. */
function stepsOf(day: AttendanceDay, lunch: number, now: number): Step[] {
  const due = day.lunch_out_at ? Date.parse(day.lunch_out_at) + lunch * 60_000 : 0;
  const left = Math.ceil((due - now) / 60_000);
  const isOut = Boolean(day.lunch_out_at && !day.lunch_in_at);
  const steps: Step[] = [{ key: "came", title: "Llegada", time: day.came_at ? clock(day.came_at) : "Sin marcar", note: day.late > 0 ? `Llegó ${hoursText(day.late)} tarde` : day.came_at ? "A tiempo" : undefined, tone: day.late > 0 ? "red" : "green", done: Boolean(day.came_at) }];
  if (lunch > 0) steps.push(
    { key: "out", title: "Salida a almorzar", time: day.lunch_out_at ? clock(day.lunch_out_at) : "Sin marcar", note: day.lunch_out_at ? "Salió a almorzar" : day.came_at ? day.left_at ? "No marcó almuerzo" : "No ha marcado la salida a almorzar" : undefined, tone: "violet", done: Boolean(day.lunch_out_at) },
    day.lunch_in_at
      ? { key: "in", title: "Regreso del almuerzo", time: clock(day.lunch_in_at), note: day.lunch_over > 0 ? `Se pasó ${hoursText(day.lunch_over)} del almuerzo` : "Volvió a tiempo", tone: day.lunch_over > 0 ? "pink" : "cyan", done: true }
      : isOut && (left <= 0 || day.left_at)
        ? { key: "in", title: "Regreso del almuerzo", time: "Sin marcar", note: `Debía volver a las ${clock(iso(due))}${left < 0 && !day.left_at ? `: lleva ${hoursText(-left)} de retraso` : ""}`, tone: "red", done: true, alert: !day.left_at }
        : isOut
          ? { key: "in", title: "Regreso del almuerzo", time: `Le quedan ${hoursText(left)}`, note: `Vuelve a las ${clock(iso(due))}`, tone: "amber", done: true, progress: Math.min(1, Math.max(0, 1 - left / lunch)) }
          : { key: "in", title: "Regreso del almuerzo", time: "Sin marcar", tone: "cyan", done: false },
  );
  steps.push({ key: "left", title: "Salida", time: day.left_at ? clock(day.left_at) : "Sin marcar", note: day.early > 0 ? `Salió ${hoursText(day.early)} antes` : day.left_at ? "Terminó su día" : undefined, tone: day.early > 0 ? "pink" : "blue", done: Boolean(day.left_at) });
  return steps;
}

/** "Trabajando" es solo quien tiene el sistema abierto en este momento. */
function cardOf(person: PayrollEmployee, day: AttendanceDay | undefined, lunch: number, now: number, { online, errands }: Online): Card {
  const isOnline = online.includes(person.id);
  const working = { group: "working", label: "Trabajando", tone: "green" } as const;
  const offline = { group: "offline", label: "Fuera de línea", tone: "gray" } as const;
  const base = { person, day, steps: [] as Step[], arrivedLate: false };
  if (!day) return { ...base, ...(isOnline ? working : { group: "other", label: "Hoy no se trabaja", tone: "gray" }) };
  const label = dayStates[day.state];
  if (person.remote) return { ...base, ...(isOnline ? working : day.state === "remote_done" ? { group: "other", label, tone: "cyan" } : offline) };
  if (person.role === "delivery") return { ...base, group: "other", label, tone: "gray" };
  if (!person.has_face && !day.came_at) return { ...base, ...(isOnline ? working : day.state === "untracked" || day.state === "pending" || day.state === "absent" ? { group: "missing", label: dayStates.pending, tone: "violet" } : { group: "other", label, tone: "gray" }) };
  const steps = stepsOf(day, lunch, now);
  const card = { ...base, steps, arrivedLate: day.late > 0 };
  if (!day.came_at && isOnline) return { ...card, ...working };
  if (!day.came_at) return { ...card, steps: day.state === "pending" ? steps : [], group: day.state === "pending" || day.state === "absent" ? "missing" : "other", label, tone: day.state === "pending" ? "violet" : day.state === "absent" ? "red" : "gray" };
  if (day.left_at) return { ...card, group: "left", label, tone: "blue" };
  if (day.lunch_out_at && !day.lunch_in_at) return steps.some((step) => step.alert) ? { ...card, group: "late", label: "No ha regresado", tone: "red" } : { ...card, group: "lunch", label, tone: "amber" };
  if (errands[person.id] !== undefined) return { ...card, group: "away", label: "Fuera de la computadora", tone: "cyan", errand: errands[person.id] };
  return { ...card, ...(isOnline ? working : offline) };
}

/** El tablero de hoy: quién trabaja, quién almuerza y quién no ha regresado, con cada registro en su color. */
export default function AttendanceToday({ payroll }: { payroll: Payroll }) {
  const [now, setNow] = useState(() => Date.now());
  const [online, setOnline] = useState<Online>({ online: [], errands: {} });
  const [chosen, setChosen] = useState<string | null>(null);
  const people = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const timer = window.setInterval(() => setNow(Date.now()), 1000);
    return () => window.clearInterval(timer);
  }, []);
  useEffect(() => {
    let active = true;
    async function look() {
      if (document.hidden) return;
      const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_online");
      if (error) console.warn("No se pudo ver quién está conectado.", error);
      else if (active) setOnline(data as Online);
    }
    void look();
    const timer = window.setInterval(() => void look(), 15_000);
    const returned = () => void look();
    document.addEventListener("visibilitychange", returned);
    return () => { active = false; window.clearInterval(timer); document.removeEventListener("visibilitychange", returned); };
  }, []);
  const cards = payroll.employees.map((person) => cardOf(person, person.days.find((day) => day.day === payroll.today), payroll.settings.lunch, now, online));
  const inGroup = (group: Card["group"]) => cards.filter((card) => card.group === group);
  const totals: { label: string; people: Card[]; tone: Tone }[] = [
    { label: "Trabajando", people: inGroup("working"), tone: "green" },
    { label: "Almorzando", people: inGroup("lunch"), tone: "amber" },
    { label: "No han regresado", people: inGroup("late"), tone: "red" },
    { label: "No han llegado", people: inGroup("missing"), tone: "violet" },
    { label: "Llegaron tarde", people: cards.filter((card) => card.arrivedLate), tone: "pink" },
    { label: "Fuera de línea", people: inGroup("offline"), tone: "gray" },
    { label: "Fuera de la computadora", people: inGroup("away"), tone: "cyan" },
    { label: "Ya salieron", people: inGroup("left"), tone: "blue" },
  ];
  const report = totals.find(({ label }) => label === chosen);

  /** Abre el reporte de un cuadro; tocarlo otra vez vuelve a mostrar a todos. */
  function choose(label: string) {
    setChosen(label === chosen ? null : label);
    window.requestAnimationFrame(() => people.current?.scrollIntoView({ behavior: "smooth", block: "nearest" }));
  }

  return (
    <section className="att-board" aria-label="Asistencia de hoy">
      <header>
        <div><h2>Hoy, {longDay(payroll.today)}</h2><p><i aria-hidden="true" /> En vivo · «Trabajando» es quien tiene el sistema abierto ahora</p></div>
        <time suppressHydrationWarning>{new Intl.DateTimeFormat("es-DO", { timeStyle: "medium", timeZone: "America/Santo_Domingo" }).format(now)}</time>
        <Link href="/admin/nomina">Ver nómina</Link>
      </header>
      <ul className="att-totals">{totals.map(({ label, people, tone }) => <li key={label}><button type="button" className={people.length === 0 ? "is-zero" : undefined} data-tone={tone} aria-pressed={label === chosen} onClick={() => choose(label)}><strong>{people.length}</strong><span>{label}</span></button></li>)}</ul>
      <div ref={people} className="att-people">
        {report && (
          <div className="att-report" data-tone={report.tone} role="status">
            <h3>{report.label}</h3>
            <span>{report.people.length === 0 ? "Nadie en este momento" : report.people.length === 1 ? "1 empleado" : `${report.people.length} empleados`}</span>
            <button type="button" onClick={() => setChosen(null)}>Ver a todos</button>
          </div>
        )}
        {(report?.people ?? cards).map(({ person, day, label, tone, steps, group, errand }) => (
          <article key={person.id} data-tone={tone} className={group === "late" ? "is-alert" : undefined}>
            <header>
              <span className="att-face">{person.face_photo ? <Image src={person.face_photo} alt="" width={60} height={60} unoptimized /> : initials(person.name)}</span>
              <h3>{person.name}</h3>
              <span className="att-state"><i aria-hidden="true" />{label}</span>
            </header>
            {errand && <p className="att-note">{errand}</p>}
            {steps.length > 0 && (
              <ol className="att-steps">
                {steps.map((step) => (
                  <li key={step.key} data-tone={step.tone} className={`${step.done ? "is-done" : ""}${step.alert ? " is-alert" : ""}`}>
                    <span><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icons[step.key]} /></svg>{step.title}</span>
                    <strong>{step.time}</strong>
                    {step.note && <small>{step.note}</small>}
                    {step.progress !== undefined && <b className="att-bar"><i style={{ width: `${step.progress * 100}%` }} /></b>}
                  </li>
                ))}
              </ol>
            )}
            {person.remote && day ? (
              <div className="att-remote">
                <span>Remoto</span>
                <strong>Lleva {hoursText(day.worked)} de {hoursText(person.remote)}</strong>
                <b className="att-bar"><i style={{ width: `${Math.min(100, day.worked / person.remote * 100)}%` }} /></b>
                {day.state === "remote_now" && day.worked < person.remote && <small>Le faltan {hoursText(person.remote - day.worked)}</small>}
              </div>
            ) : !person.has_face && !day?.came_at && person.role !== "delivery" ? <p className="att-note">Falta registrar su rostro en Empleados</p>
              : person.role === "delivery" ? <p className="att-note">Los delivery no marcan asistencia</p> : null}
          </article>
        ))}
        {cards.length === 0 && <p className="att-note">No hay empleados de la tienda.</p>}
      </div>
    </section>
  );
}
