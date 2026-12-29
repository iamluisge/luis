export type AttendanceDay = {
  day: string; state: keyof typeof dayStates; came_at: string | null; lunch_out_at: string | null; lunch_in_at: string | null; left_at: string | null;
  worked: number; late: number; lunch_over: number; early: number; missing: number; extra: number; note: string | null; edited: boolean;
};
export type PayrollEmployee = {
  id: string; name: string; role: string; hired_on: string | null; paid_at: string | null; has_face: boolean; face_photo: string | null;
  /** Los minutos al día que trabaja desde casa, y qué días de la quincena son así. No está antes de pegar el archivo de remotos. */
  remote?: number | null; remote_days?: string[];
  salary: number | null; monthly: number | null; day_rate: number | null; hour_rate: number | null; discount: number | null; pay: number | null;
  /** Minutos sin actividad que ya van dentro de "missing". Las quincenas pagadas antes no lo tienen. */
  idle?: number;
  missing: number; worked: number; late: number; lunch_over: number; early: number; extra: number; covered: number; owed: number; extra_left: number; absences: number; no_exit: number; days: AttendanceDay[];
};
export type Payroll = {
  today: string; ends: string; employees: PayrollEmployee[]; closed: { day: string; note: string; closes: string | null }[];
  settings: { opens: string; closes: string; lunch: number; grace: number };
};

/** Desde dónde se conecta: en la tienda, en otra parte, o todavía no se ha guardado el Wi-Fi. */
export type StoreNetwork = "store" | "other" | "unset";

export const dayStates = {
  present: "Trabajó", working: "Trabajando", lunch: "En su almuerzo", no_return: "Falta: no regresó del almuerzo", no_exit: "No marcó la salida", absent: "Faltó", pending: "No ha llegado", excused: "Justificado",
  remote_now: "En curso", remote_done: "Cumplió su horario", remote_short: "No cumplió su horario", remote_first: "Primer día en remoto",
  closed: "Tienda cerrada", extra: "Día extra", untracked: "Sin control todavía", not_hired: "No había empezado",
};

/** 525 → "8 h 45 min". */
export const hoursText = (minutes: number) => minutes < 60 ? `${minutes} min` : `${Math.floor(minutes / 60)} h${minutes % 60 ? ` ${minutes % 60} min` : ""}`;
/** La hora en la tienda: "8:02 a. m.". */
export const clock = (date: string) => new Intl.DateTimeFormat("es-DO", { timeStyle: "short", timeZone: "America/Santo_Domingo" }).format(new Date(date));
/** La misma, como la usa un campo de hora: "08:02". */
export const clockField = (date: string | null) => date ? new Intl.DateTimeFormat("en-GB", { hour: "2-digit", minute: "2-digit", timeZone: "America/Santo_Domingo" }).format(new Date(date)) : "";
export const storeToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());

/** El primer día de la quincena de una fecha. */
export const periodStart = (day: string) => `${day.slice(0, 8)}${Number(day.slice(8)) < 16 ? "01" : "16"}`;
/** La quincena anterior (-1) o la siguiente (1). */
export function movePeriod(starts: string, step: 1 | -1) {
  const date = new Date(`${starts}T00:00:00Z`);
  date.setUTCDate(date.getUTCDate() + (step === 1 ? 16 : -1));
  return periodStart(date.toISOString().slice(0, 10));
}

export const monthWorkDays = 21.67;
/** Lo mismo que calcula la base de datos: el mes son dos quincenas. */
export const payRates = (biweekly: number, fullDay: number) => {
  const day = biweekly * 2 / monthWorkDays;
  return { monthly: biweekly * 2, day, hour: day * 60 / fullDay };
};

export const needsDatabase = (error: { code?: string }) => error.code === "PGRST202";
export const missingDatabase = "Falta un paso: ejecuta en Supabase el código de asistencia y nómina.";

/** Los cuatro registros del día, en su orden. */
export const dayMarks = { came: "Llegada", lunch_out: "Salida a almorzar", lunch_in: "Regreso del almuerzo", left: "Salida" };
export type DayMark = keyof typeof dayMarks;

/** "8:00 a. m. · almuerzo 12:00 p. m. a 1:15 p. m. · 6:00 p. m.", con raya en lo que no marcó. */
export function marksText(day: AttendanceDay) {
  if (!day.came_at) return "";
  const time = (date: string | null) => date ? clock(date) : "—";
  return `${time(day.came_at)}${day.lunch_out_at ? ` · almuerzo ${time(day.lunch_out_at)} a ${time(day.lunch_in_at)}` : ""} · ${time(day.left_at)}`;
}

/** Lo que no cumplió ese día, en palabras. */
export const faultsText = (day: AttendanceDay) => [
  day.late > 0 && `Llegó ${hoursText(day.late)} tarde`,
  day.lunch_over > 0 && `Se pasó ${hoursText(day.lunch_over)} del almuerzo`,
  day.early > 0 && `Salió ${hoursText(day.early)} antes`,
].filter(Boolean).join(" · ");
