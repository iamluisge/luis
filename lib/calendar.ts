export type DeliveryDay = { province: string; sector: string; weekday: number };
export const weekdays = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
/** Como se leen en una semana de trabajo: el domingo va al final. */
export const weekOrder = [1, 2, 3, 4, 5, 6, 0];

/** "lunes, jueves y sábado". */
export function daysText(days: number[], t: (text: string) => string = (text) => text) {
  const names = weekOrder.filter((day) => days.includes(day)).map((day) => t(weekdays[day]));
  return names.length > 1 ? `${names.slice(0, -1).join(", ")} ${t("y")} ${names[names.length - 1]}` : names.join("");
}

/** Los navegadores no traen fechas en criollo: salen en francés. "lunes, 4 de enero" a partir de una fecha sin hora (AAAA-MM-DD). */
export const longDay = (date: string, language = "es") => new Intl.DateTimeFormat(language === "ht" ? "fr" : language, { weekday: "long", day: "numeric", month: "long", timeZone: "UTC" }).format(new Date(`${date}T00:00:00Z`));
