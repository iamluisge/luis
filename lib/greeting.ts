import type { Language } from "@/lib/i18n";

export type DayPart = "morning" | "afternoon" | "night";

const greetings: Record<Language, Record<DayPart, string> & { welcomes: string[] }> = {
  es: { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches", welcomes: ["Soy Winky y te doy la bienvenida a Winkel.", "Aquí está Winky, moviendo la colita de verte. ¡Bienvenida la alegría a Winkel!", "Winky reportándose. ¡Qué bueno tenerte en Winkel!", "Te olfateé desde la puerta. ¡Winky te recibe en Winkel!", "Ya calenté los motores y las patitas. ¡Winkel te da la bienvenida!"] },
  en: { morning: "Good morning", afternoon: "Good afternoon", night: "Good evening", welcomes: ["I'm Winky, and I welcome you to Winkel.", "Winky here, tail wagging. Welcome to Winkel!"] },
  ht: { morning: "Bonjou", afternoon: "Bonswa", night: "Bonswa", welcomes: ["Se mwen menm Winky. Byenveni nan Winkel."] },
};

export const isDayPart = (value: unknown): value is DayPart => value === "morning" || value === "afternoon" || value === "night";
export const isLanguage = (value: unknown): value is Language => typeof value === "string" && Object.hasOwn(greetings, value);

/** La parte del día en la tienda, sin importar la hora del dispositivo. */
export function currentDayPart(now = new Date()): DayPart {
  const hour = Number(new Intl.DateTimeFormat("en-US", { timeZone: "America/Santo_Domingo", hour: "numeric", hourCycle: "h23" }).format(now));
  return hour >= 5 && hour < 12 ? "morning" : hour >= 12 && hour < 19 ? "afternoon" : "night";
}

/** El primer nombre, o vacío si la cuenta no tiene un nombre de persona. */
export function firstNameOf(fullName: string) {
  const [first = ""] = fullName.trim().split(/\s+/);
  return /^[\p{L}'-]{2,30}$/u.test(first) ? first[0].toLocaleUpperCase("es") + first.slice(1).toLocaleLowerCase("es") : "";
}

/** Cada día Winky recibe con una frase distinta. */
export function greetingOf(part: DayPart, name: string, language: Language, turn: number) {
  const hello = `${greetings[language][part]}${name && `, ${name}`}!`;
  return { hello: language === "es" ? `¡${hello}` : hello, welcome: greetings[language].welcomes[turn % greetings[language].welcomes.length] };
}
