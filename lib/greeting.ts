import type { Language } from "@/lib/i18n";

export type DayPart = "morning" | "afternoon" | "night";

const greetings: Record<Language, Record<DayPart, string> & { welcomes: string[] }> = {
  es: { morning: "Buenos días", afternoon: "Buenas tardes", night: "Buenas noches", welcomes: ["Soy Winky y te doy la bienvenida a Winkel.", "Aquí está Winky, moviendo la colita de verte. ¡Bienvenida la alegría a Winkel!", "Winky reportándose. ¡Qué bueno tenerte en Winkel!", "Te olfateé desde la puerta. ¡Winky te recibe en Winkel!", "Ya calenté los motores y las patitas. ¡Winkel te da la bienvenida!",
    "Llegaste justo cuando le estaba contando un secreto al inventario. ¡Bienvenida la visita!",
    "Me peiné las dos orejas para recibirte. ¡Winkel ya está de fiesta!",
    "Puse la alfombra roja, pero me acosté encima. ¡Pasa, que hay espacio en Winkel!",
    "Tenía el presentimiento en la punta de la cola: ¡hoy venías a Winkel!",
    "Suelta todo y ven, que Winky te guardó el mejor puesto de Winkel.",
    "Si la alegría tuviera timbre, acaba de sonar. ¡Qué gusto verte en Winkel!",
    "Estaba ensayando mi cara seria, pero llegaste y se me cayó. ¡Bienvenida la sonrisa a Winkel!",
    "Conté hasta diez esperándote. Bueno, hasta cuatro, que son mis patas. ¡Entra a Winkel!",
    "¡Se prendió esto! Winky y todo Winkel te estaban esperando.",
    "Hoy amanecí con la nariz brillante y ya sé por qué: ¡venías a Winkel!",
    "Avisé a todos los estantes que llegabas, y se pusieron derechitos. ¡Winkel te recibe!",
    "Di tres vueltas antes de sentarme y las tres fueron de alegría. ¡Qué bueno que viniste a Winkel!",
    "Aquí Winky, jefa de abrazos y de huesitos. ¡Winkel es tu casa!",
    "Escondí mi juguete favorito para atenderte sin distraerme. ¡Bienvenida la buena compañía a Winkel!",
    "Mi cola va a tal velocidad que ya refresca la tienda. ¡Qué gusto tenerte en Winkel!",
    "Pensé en recibirte con flores, pero me las comí. ¡Te recibo con cariño en Winkel!",
    "Entra con confianza, que aquí la única que ladra soy yo. ¡Winkel te da la bienvenida!"] },
  en: { morning: "Good morning", afternoon: "Good afternoon", night: "Good evening", welcomes: ["I'm Winky, and I welcome you to Winkel.", "Winky here, tail wagging. Welcome to Winkel!", "I rolled out the red carpet, then I napped on it. Come on in to Winkel!", "I combed both ears just for you. Welcome to Winkel!", "My tail told me you were coming. So happy to see you at Winkel!", "I was practicing my serious face, but then you showed up. Welcome to Winkel!", "I saved you the best spot in the house. Welcome to Winkel!", "I hid my favorite toy so I can give you all my attention. Welcome to Winkel!"] },
  ht: { morning: "Bonjou", afternoon: "Bonswa", night: "Bonswa", welcomes: ["Se mwen menm Winky. Byenveni nan Winkel.", "Winky kontan wè ou. Byenveni nan Winkel!", "Mwen t ap tann ou. Antre non, Winkel se lakay ou!", "Ke mwen ap souke tèlman mwen kontan. Byenveni nan Winkel!", "Mwen kenbe pi bon plas la pou ou. Byenveni nan Winkel!"] },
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

const bagKey = (language: Language) => `winkel-bienvenidas-${language}`;
/** Baraja las bienvenidas: no se repite ninguna hasta que salen todas, ni salen dos veces en el mismo orden. */
function bagOf(language: Language): number[] {
  const count = greetings[language].welcomes.length;
  let saved: number[] = [];
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(bagKey(language)) ?? "[]");
    if (Array.isArray(parsed)) saved = parsed.filter((turn): turn is number => Number.isInteger(turn) && turn >= 0 && turn < count);
  } catch { /* Lo guardado no sirve: se baraja otra vez. */ }
  // Siempre quedan dos por lo menos: la de ahora y la próxima, que se deja preparada.
  if (saved.length < 2) {
    const fresh = Array.from({ length: count }, (_, turn) => turn).filter((turn) => !saved.includes(turn));
    for (let at = fresh.length - 1; at > 0; at--) {
      const other = Math.floor(Math.random() * (at + 1));
      [fresh[at], fresh[other]] = [fresh[other], fresh[at]];
    }
    saved = [...saved, ...fresh];
  }
  return saved;
}

/** La bienvenida que toca ahora, y la que tocará la próxima vez. */
export function takeWelcome(language: Language) {
  const [turn, ...rest] = bagOf(language);
  window.localStorage.setItem(bagKey(language), JSON.stringify(rest));
  return { turn, next: rest[0] };
}

export const welcomesOf = (language: Language) => greetings[language].welcomes;

/** Cada vez Winky recibe con una frase distinta. */
export function greetingOf(part: DayPart, name: string, language: Language, turn: number) {
  const hello = `${greetings[language][part]}${name && `, ${name}`}!`;
  return { hello: language === "es" ? `¡${hello}` : hello, welcome: greetings[language].welcomes[turn % greetings[language].welcomes.length] };
}
