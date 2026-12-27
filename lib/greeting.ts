export const dayParts = { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches" } as const;
export type DayPart = keyof typeof dayParts;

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

export const helloOf = (part: DayPart, name: string) => `¡${dayParts[part]}${name && `, ${name}`}!`;
export const welcomeText = "Te damos la bienvenida a Winkel.";
