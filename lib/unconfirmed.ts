import { publicSite } from "@/lib/deliveries";
import { formatPhone } from "@/lib/dominican-republic";
import { firstName } from "@/lib/win-back";

/** Quien creó su cuenta y le falta confirmar algo, como lo devuelve "live_list". "verified": ya confirmó su WhatsApp. "email_ok": ya confirmó su correo. */
export type Unconfirmed = { id: string; name: string | null; phone: string | null; email: string | null; at: string; verified: boolean; email_ok?: boolean; told: "waiting" | "sending" | "sent" | "failed" | null; told_at: string | null };

const oneDay = 24 * 3600_000;
type Reminded = Pick<Unconfirmed, "verified" | "email_ok" | "phone" | "told" | "told_at">;
/** Se le escribe por lo que ya confirmó: lo otro podría ser de otra persona. Nulo si no confirmó nada. */
export const reminderWay = (person: Reminded) => person.email_ok ? "email" : person.verified && person.phone ? "whatsapp" : null;
/** Se le puede escribir, y no se le ha escrito hoy. La base de datos lo comprueba otra vez. */
export const canRemind = (person: Reminded, now: number) =>
  reminderWay(person) !== null && !(person.told && person.told !== "failed" && now - Date.parse(person.told_at!) < oneDay);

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

Mira también en la carpeta de spam.

⏳ Tienes *3 días* para terminar. Después se borra el registro y tendrías que empezar de nuevo.

¿Necesitas ayuda para terminar? Escríbeme por aquí.`;
}

/** Por correo, a quien le falta confirmar el WhatsApp. Al entrar en su cuenta le llega el código, y ahí mismo puede corregir el número. */
export function missingWhatsApp(person: Pick<Unconfirmed, "name" | "phone">) {
  const name = firstName(person.name ?? "");
  return {
    subject: "Te falta un paso en Winkel: confirma tu WhatsApp",
    title: name ? `¡Ya casi, ${name}!` : "¡Ya casi!",
    text: `Ya confirmaste tu correo, pero todavía falta confirmar tu WhatsApp para terminar de crear tu cuenta.\n\n${person.phone ? `El número que pusiste es ${formatPhone(person.phone)}. ` : ""}Entra en tu cuenta: te mandamos un código por WhatsApp y lo escribes ahí. Si el número está mal, ahí mismo lo cambias.`,
    button: { name: "Confirmar mi WhatsApp", link: `${publicSite()}/?account=login` },
    end: "Tienes 3 días para terminar. Después se borra el registro y tendrías que empezar de nuevo. ¿Necesitas ayuda para terminar? Escríbenos por WhatsApp y te ayudamos.",
  };
}
