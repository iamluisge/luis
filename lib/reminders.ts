import { publicSite } from "@/lib/deliveries";
import { reservedUntil } from "@/lib/orders";

export type ReminderKind = "due" | "route";
type Contact = { order_id: string; customer_id: string; number: number; units: number; total: number; first_name: string; name: string; phone: string | null };
/** Lo que contesta el cliente en el enlace del aviso. */
export type RouteReply = "yes" | "no" | "more";
export const replyNames: Record<RouteReply, string> = { yes: "Sí quiere recibirlo", more: "Quiere agregar algo más", no: "No por ahora" };
/** Lo que devuelve "due_orders". */
export type DueOrder = Contact & { created_at: string; contacted_at: string | null; seller: string | null };
/** Lo que devuelve "preparing_today". */
export type RouteToday = { id: string; name: string; customers: (Contact & { contacted: boolean; delivery_days: number[]; public_token: string; reply: RouteReply | null; reply_note: string | null })[] };

const articles = (units: number) => `${units} ${units === 1 ? "artículo" : "artículos"}`;
export const dueDate = (createdAt: string) => new Intl.DateTimeFormat("es-DO", { weekday: "long", day: "numeric", month: "long", timeZone: "America/Santo_Domingo" }).format(reservedUntil(createdAt));

/** Con la hora: «domingo, 27 de diciembre, 11:45 a. m.». */
const dueMoment = (createdAt: string) => new Intl.DateTimeFormat("es-DO", { weekday: "long", day: "numeric", month: "long", hour: "numeric", minute: "2-digit", hour12: true, timeZone: "America/Santo_Domingo" }).format(reservedUntil(createdAt));

/** Los mensajes sin el saludo. Los automáticos dicen lo mismo con su plantilla: docs/plantillas-whatsapp.md. */
export const dueText = (order: Pick<DueOrder, "number" | "units" | "created_at">) =>
  `Esperamos que esté muy bien. 😊 Le escribimos de Winkel porque su pedido N.º ${order.number}, de ${articles(order.units)}, está próximo a vencer.

✅ Si lo va a recibir, por favor finalícelo para darle salida.
🛍️ Si desea agregar algo más, todavía está a tiempo.
❌ Si ya no lo desea, por favor anúlelo.

⏰ Si no lo finaliza, el sistema lo elimina el ${dueMoment(order.created_at).replace(/\.$/, "")}.

Puede hacerlo desde su carrito en la página o respondiendo a este mensaje, y con gusto le ayudamos.`;
export const routeText = (order: Pick<Contact, "number" | "units"> & { public_token: string }) =>
  `Hoy estamos preparando los pedidos de tu zona en Winkel. ¿Deseas recibir tu apartado N.º ${order.number}, de ${articles(order.units)}, en esta entrega? Responde hoy SÍ o NO en este enlace, y ahí mismo dinos si quieres agregar algo más: ${inviteLink(order.public_token)}`;
export const inviteLink = (token: string) => `${publicSite()}/confirmar/${token}`;
/** Lo que va en la plantilla de WhatsApp de cada aviso, en orden. */
export const dueVariables = (order: Pick<DueOrder, "number" | "units" | "created_at" | "first_name">) => [order.first_name, String(order.number), articles(order.units), dueDate(order.created_at)];
export const routeVariables = (order: Pick<Contact, "number" | "units" | "first_name"> & { public_token: string }) => [order.first_name, String(order.number), articles(order.units), inviteLink(order.public_token)];
/**
 * A quien lleva 15 días sin comprar, con el estilo de Winky. Van varios: los mensajes idénticos parecen
 * publicidad, y WhatsApp puede bloquear el número.
 */
const inactiveTexts = [
  (name: string) => `¡Hola, ${name}! 👋 Le habla Winky, de Winkel. Pasé lista y usted lleva más de 15 días sin venir 😅 ¿Qué pasó? ¿Hicimos algo mal la última vez? Cuénteme con confianza, que aquí se aceptan quejas, sugerencias y hasta chismes.`,
  (name: string) => `¡Saludos, ${name}! 🕵️ Winky, de Winkel, abrió una investigación: el caso del cliente desaparecido. Usted tiene más de 15 días sin comprar y nos hace falta. ¿Cómo le fue la última vez? Si algo no le gustó, dígamelo sin pena, que queremos arreglarlo.`,
  (name: string) => `${name}, ¿todo bien por allá? 🤗 Soy Winky, de Winkel. Ya hasta el carrito pregunta por usted 🛒 ¿Fue el precio, la entrega o algo que hicimos mal? Respóndame por aquí con toda confianza: su opinión nos ayuda a mejorar.`,
  (name: string) => `¡Hola, ${name}! 😄 Winky, de Winkel, reportándose. Usted lleva más de 15 días sin comprar, y no quiero pensar que nos cambió por otra tienda 💔 ¿Qué pasó la última vez? Si le fallamos en algo, cuénteme y lo resolvemos.`,
];
/** Por WhatsApp va sin el enlace de la página: ya le estamos escribiendo ahí. */
export const inactiveText = (name: string, turn: number) => `${inactiveTexts[turn % inactiveTexts.length](name)}\n\nY si solo era falta de tiempo, aquí le esperamos.`;
export const greet = (name: string, text: string) => `Hola, ${name}. ${text}`;
