export type Period = "today" | "week" | "month" | "last" | "custom";
export const periods: Record<Period, string> = { today: "Hoy", week: "Últimos 7 días", month: "Este mes", last: "Mes pasado", custom: "Elegir fechas" };
export const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());
const iso = (date: Date) => date.toISOString().slice(0, 10);
export const addDays = (day: string, days: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000));

export function rangeOf(period: Exclude<Period, "custom">) {
  const now = today();
  const [year, month] = now.split("-").map(Number);
  if (period === "today") return { from: now, to: now };
  if (period === "week") return { from: addDays(now, -6), to: now };
  if (period === "month") return { from: `${now.slice(0, 8)}01`, to: now };
  return { from: iso(new Date(Date.UTC(year, month - 2, 1))), to: iso(new Date(Date.UTC(year, month - 1, 0))) };
}

export const dayName = (day: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Intl.DateTimeFormat("es-DO", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));

/** Las mismas fechas, un mes antes. Un mes completo se compara con el mes completo. */
export function monthBefore({ from, to }: { from: string; to: string }) {
  const move = (day: string) => {
    const [year, month, date] = day.split("-").map(Number);
    const last = new Date(Date.UTC(year, month - 1, 0)).getUTCDate();
    const isLast = date === new Date(Date.UTC(year, month, 0)).getUTCDate();
    return iso(new Date(Date.UTC(year, month - 2, isLast ? last : Math.min(date, last))));
  };
  return { from: from.endsWith("-01") ? `${move(from).slice(0, 8)}01` : move(from), to: move(to) };
}
