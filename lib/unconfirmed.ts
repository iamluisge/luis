import { publicSite } from "@/lib/deliveries";
import { firstName } from "@/lib/win-back";

/** Quien creó su cuenta y no ha confirmado el correo, como lo devuelve "live_list". "verified": ya confirmó su WhatsApp. */
export type Unconfirmed = { id: string; name: string | null; phone: string | null; email: string | null; at: string; verified: boolean; told: "waiting" | "sending" | "sent" | "failed" | null; told_at: string | null };

const oneDay = 24 * 3600_000;
/** Se le puede escribir: confirmó su WhatsApp y no se le ha mandado hoy. La base de datos lo comprueba otra vez. */
export const canRemind = (person: Pick<Unconfirmed, "verified" | "phone" | "told" | "told_at">, now: number) =>
  person.verified && Boolean(person.phone) && !(person.told && person.told !== "failed" && now - Date.parse(person.told_at!) < oneDay);

/** Abre la página donde pide otro enlace o cambia el correo. */
export const finishLink = (account: string) => `${publicSite()}/?account=correo&cuenta=${account}`;

// Van varios: los mensajes idénticos parecen publicidad, y WhatsApp puede bloquear el número.
const openings = [
  (hello: string) => `${hello} 👋 Soy Winky, de *Winkel*. Ya confirmaste tu WhatsApp, pero todavía falta *confirmar tu correo* para terminar de crear tu cuenta.`,
  (hello: string) => `${hello} 😊 Te habla Winky, de *Winkel*. Tu cuenta está casi lista: solo te falta *confirmar tu correo*.`,
  (hello: string) => `${hello} 🐶 Winky, de *Winkel*, por aquí. Te quedaste a un pasito: todavía *no has confirmado tu correo* y tu cuenta no está terminada.`,
];
export function unconfirmedText(person: Pick<Unconfirmed, "id" | "name" | "email">, turn: number) {
  const name = firstName(person.name ?? "");
  return `${openings[turn % openings.length](name ? `¡Hola, *${name}*!` : "¡Hola!")}

${person.email ? `📧 El correo que pusiste es:\n${person.email}\n\n` : ""}Si no te llegó el mensaje o ese correo está mal, entra aquí. Puedes pedir que te lo reenviemos o cambiar el correo 👇
${finishLink(person.id)}

Mira también en la carpeta de spam. ¿Necesitas ayuda para terminar? Escríbeme por aquí.`;
}
