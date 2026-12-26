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

/** Los mensajes sin el saludo. Los automáticos dicen lo mismo con su plantilla: docs/plantillas-whatsapp.md. */
export const dueText = (order: Pick<DueOrder, "number" | "units" | "created_at">) =>
  `Tu apartado N.º ${order.number} en Winkel, de ${articles(order.units)}, vence el ${dueDate(order.created_at)}. Después de esa fecha se elimina. Responde a este mensaje para finalizar tu pedido y no perderlo.`;
export const routeText = (order: Pick<Contact, "number" | "units"> & { public_token: string }) =>
  `Hoy estamos preparando los pedidos de tu zona en Winkel. ¿Deseas recibir tu apartado N.º ${order.number}, de ${articles(order.units)}, en esta entrega? Responde hoy SÍ o NO en este enlace, y ahí mismo dinos si quieres agregar algo más: ${inviteLink(order.public_token)}`;
export const inviteLink = (token: string) => `${publicSite()}/confirmar/${token}`;
/** Lo que va en la plantilla de WhatsApp de cada aviso, en orden. */
export const dueVariables = (order: Pick<DueOrder, "number" | "units" | "created_at" | "first_name">) => [order.first_name, String(order.number), articles(order.units), dueDate(order.created_at)];
export const routeVariables = (order: Pick<Contact, "number" | "units" | "first_name"> & { public_token: string }) => [order.first_name, String(order.number), articles(order.units), inviteLink(order.public_token)];
export const inactiveText = () =>
  `Hace unos días que no pasas por Winkel y queremos saber si todo va bien. Tenemos mercancía disponible con tus precios de mayorista. Mira lo que hay en ${publicSite()} o responde a este mensaje y te ayudamos con tu próximo pedido.`;
export const greet = (name: string, text: string) => `Hola, ${name}. ${text}`;
