export type AttendanceDay = {
  day: string; state: keyof typeof dayStates; came_at: string | null; left_at: string | null;
  worked: number; late: number; missing: number; extra: number; note: string | null; edited: boolean;
};
export type PayrollEmployee = {
  id: string; name: string; role: string; hired_on: string | null; paid_at: string | null; has_face: boolean; face_photo: string | null;
  salary: number | null; monthly: number | null; day_rate: number | null; hour_rate: number | null; discount: number | null; pay: number | null;
  missing: number; worked: number; late: number; extra: number; absences: number; no_exit: number; days: AttendanceDay[];
};
export type Payroll = {
  today: string; ends: string; employees: PayrollEmployee[]; closed: { day: string; note: string }[];
  settings: { opens: string; closes: string; lunch: number; grace: number };
};

export const dayStates = {
  present: "Trabajó", working: "Trabajando", no_exit: "No marcó la salida", absent: "Faltó", pending: "No ha llegado", excused: "Justificado",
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
