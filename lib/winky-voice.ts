import type { Language } from "@/lib/i18n";
import allLines from "@/lib/winky-voice-lines.json";

/**
 * Lo que Winky le dice al equipo cuando entra algo nuevo, en el idioma de cada quien. El servidor arma el mismo texto antes de ponerle voz.
 * En lib/winky-voice-lines.json, "late" es cuando pasó un rato y no ha entrado a verlas: con más formalidad, y sin decir cuánto tiempo pasó.
 * "again", cuando dijo que más tarde y sigue sin ir: vuelve en broma. "police", cuando llega por falta de actividad.
 */
const linesOf = (language: Language) => allLines[language];
const fill = (line: string, values: Record<string, string | number>) => line.replace(/\{(\w+)\}/g, (_all, key: string) => String(values[key] ?? ""));
/** El navegador no sabe hacer listas en criollo. */
const listed = (language: Language, items: string[]) => language !== "ht" ? new Intl.ListFormat(language).format(items) : items.length < 2 ? items.join("") : `${items.slice(0, -1).join(", ")} ak ${items.at(-1)}`;

/** "late": lleva un rato sin ir a verlas. "again": ya se le había dicho y sigue sin ir. "turn" sube de uno en uno, para no repetir. */
export type StaffNote = { senders: string[]; topics: string[]; turn: number; late?: boolean; again?: boolean; /** Artículos que volvieron y los clientes que los querían. */ back?: { product: string; customer: string }[] };

/** Un nombre sin signos que la voz no deba leer. */
export const cleanName = (value: unknown, longest: number) => (typeof value === "string" ? value : "").replace(/[^\p{L}\p{M}\p{N} .,'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, longest);

const unnamed = "la administración";
/** Solo el nombre, sin nada que la voz no deba leer. */
export const senderName = (name: string | null) => (name ?? "").replace(/·.*$/, "").replace(/[^\p{L}\p{M} .'-]/gu, "").trim().split(/\s+/)[0]?.slice(0, 24) || unnamed;

export function noteText({ senders, topics, turn, late, again, back = [] }: StaffNote, language: Language = "es") {
  const lines = linesOf(language);
  const pick = (options: string[]) => options[turn % options.length];
  if (senders.length > 0) {
    const names = listed(language, senders.slice(0, 3).map((sender) => sender === unnamed ? lines.one.admin : sender));
    if (late) return fill(pick(again ? lines.againMessages : senders.length > 1 ? lines.lateMessages : lines.lateMessage), { names });
    return fill(senders.length === 1 ? lines.one.message : lines.one.messages, { names, ending: pick(lines.messageEndings) });
  }
  if (back.length > 0 && !late) {
    const [{ product, customer }] = back;
    return fill(lines.one.back, { product, customer: customer || lines.one.customer }) + (back.length > 1 ? fill(lines.one.more, { count: back.length - 1 }) : "");
  }
  if (late) return pick(again ? lines.again : lines.late);
  const spoken: Record<string, string> = lines.topics;
  const known = topics.filter((topic) => topic in spoken);
  return known.length === 1 ? fill(lines.one.topic, { topic: spoken[known[0]], ending: pick(lines.endings) }) : pick(lines.many);
}

/** Un cliente que no queda en la ruta del día. */
export const outsideText = (main: string, places: string[], count: number, language: Language = "es") =>
  fill(linesOf(language).one[count === 1 ? "outside" : "outsides"], { main, count, places: listed(language, places.slice(0, 4)) });

/** Llega de policía cuando alguien lleva rato sin actividad. */
export function policeText(turn: number, language: Language = "es") {
  const { police } = linesOf(language);
  return police[turn % police.length];
}

/** Llega de policía cuando le van a vender a un cliente con el código cancelado. */
const cancelledLines = {
  es: ["¡Alto ahí! Le habla la oficial Winky. Este cliente tiene el código cancelado, y no se le puede hacer ningún apartado. Para reactivarlo, tiene que depositar trescientos noventa pesos.", "¡Alto ahí! Le habla la oficial Winky. Este código está cancelado para siempre. No se le puede vender más a este cliente."],
  en: ["Freeze! Officer Winky here. This customer's code is cancelled, so no orders can be placed. To reactivate it, they must deposit three hundred ninety pesos.", "Freeze! Officer Winky here. This code is cancelled for good. We can't sell to this customer anymore."],
  ht: ["Kanpe la! Se ajan Winky k ap pale. Kòd kliyan sa a anile, ou pa ka fè okenn kòmand pou li. Pou reaktive l, li dwe depoze twasan katrevendis peso.", "Kanpe la! Se ajan Winky k ap pale. Kòd sa a anile pou tout tan. Nou pa ka vann kliyan sa a ankò."],
};
export const cancelledText = (permanent: boolean, language: Language = "es") => cancelledLines[language][permanent ? 1 : 0];

/** Llega de policía a decirle al cliente que le cancelaron un pedido: el primero o el segundo. */
const strikeLines = {
  es: ["¡Alto ahí! Te habla la oficial Winky. Cancelamos un pedido tuyo, porque no se cumplió con lo acordado. Ya llevas uno. Si llegas a tres, se cancela tu código.", "¡Alto ahí! Te habla la oficial Winky. Cancelamos otro pedido tuyo, y ya llevas dos. Con uno más, se cancela tu código."],
  en: ["Freeze! Officer Winky here. We cancelled one of your orders because the agreement was not honoured. That's one. At three, your code is cancelled.", "Freeze! Officer Winky here. We cancelled another one of your orders, and that makes two. One more, and your code is cancelled."],
  ht: ["Kanpe la! Se ajan Winky k ap pale avè w. Nou anile yon kòmand ou, paske ou pa t respekte sa nou te dakò a. Sa fè youn. Si ou rive nan twa, n ap anile kòd ou.", "Kanpe la! Se ajan Winky k ap pale avè w. Nou anile yon lòt kòmand ou, e sa fè de. Yon lòt ankò, n ap anile kòd ou."],
};
export const strikeText = (total: 1 | 2, language: Language = "es") => strikeLines[language][total - 1];

/** Al marcar la asistencia: solo se oye, sin que ella salga. */
export const punchedText = {
  good: { es: "¡Registro exitoso!", en: "Successfully registered!", ht: "Anrejistreman an reyisi!" },
  bad: { es: "¡Error! Tu asistencia no se registró. Inténtalo otra vez.", en: "Error! Your attendance was not registered. Please try again.", ht: "Erè! Prezans ou pa anrejistre. Tanpri eseye ankò." },
};

export const helloText = {
  es: "¡Hola! Soy Winky, tu asistente virtual. ¿En qué te puedo ayudar?",
  en: "Hi! I'm Winky, your virtual assistant. How can I help you?",
  ht: "Bonjou! Mwen se Winky, asistan vityèl ou. Kisa m ka fè pou ou?",
};
