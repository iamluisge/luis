import type { SupabaseClient } from "@supabase/supabase-js";
import { customerAlert, type CustomerAlert } from "@/lib/customer-alert";
import { emailAccount, hasEmail } from "@/lib/email";
import { alertHtml } from "@/lib/email-look";
import { hasWhaticket, sendWhatsApp, uploadPhoto } from "@/lib/whaticket";

/** Solo en el servidor. Los avisos salen uno cada 2 minutos; las ubicaciones, 5 cada 5 minutos, y el recordatorio de confirmar el correo, uno cada 5 segundos: la base de datos lleva la cuenta y el turno. */
type Kind = "due" | "route" | "inactive" | "price" | "location" | "cancelled" | "reactivated" | "stock" | "strike" | "unconfirmed";
export type QueuedMessage = { kind: Kind; order_id?: string; customer_id?: string; phone: string; name: string; body: string; variables: string[]; queued_by?: string };
type Claimed = { id: number; kind: Kind; phone: string; name: string; body: string; variables: string[] };
const campaigns: Record<Kind, string> = { due: "Apartados por vencer", route: "Rutas de hoy", inactive: "Clientes sin comprar", price: "Cambios de precio", location: "Ubicaciones para entrega", cancelled: "Códigos cancelados", reactivated: "Códigos reactivados", stock: "Apartados agotados", strike: "Pedidos cancelados", unconfirmed: "Cuentas sin confirmar" };

/** Los pone en fila y devuelve cuántos entraron; quien ya estaba en ella no se repite. "client" usa la clave de servicio. */
export async function queueWhatsApp(client: SupabaseClient, messages: QueuedMessage[]) {
  const { data, error } = await client.rpc("queue_whatsapp", { p_rows: messages });
  if (error) throw error;
  return data as number;
}

/** Los avisos que, a quien tiene cuenta en la página, también le llegan por correo, con su asunto. */
const emailed: Partial<Record<Kind, string>> = { stock: "Retiramos algo de tu apartado", strike: "Cancelamos tu pedido", cancelled: "Tu código fue cancelado" };

/** Con la misma clave no sale dos veces. */
async function emailToo(client: SupabaseClient, id: number, subject: string, body: string, alert: CustomerAlert | null) {
  if (!hasEmail()) return;
  const { data, error } = await client.rpc("queue_line_account", { p_id: id });
  // Falta instalar 20261231050000_removal_notices.sql.
  if (error) { if (error.code !== "PGRST202") throw error; return; }
  if (data) await emailAccount(client, data as string, `apartado-${id}`, subject, body.replaceAll("*", ""), alert ? alertHtml(alert) : undefined);
}

/** La alerta con su dibujo. Si no se puede preparar, el mensaje sale solo con el texto. */
async function alertMedia(alert: CustomerAlert | null) {
  if (!alert || !hasWhaticket()) return undefined;
  try {
    const { alertPhoto } = await import("@/lib/alert-photo");
    return await uploadPhoto(await alertPhoto(alert), "alerta-winkel.png");
  } catch (cause) {
    console.error("No se pudo preparar la foto de la alerta.", cause);
    return undefined;
  }
}

/** Lo que puede durar un grupo antes de que Vercel corte la función. Lo que falte sigue en el próximo minuto. */
const longestRun = 38_000;

/** Manda el que toca y, cuando ese salió, espera unos segundos y pide el siguiente, como los escribiría una persona. La base de datos no entrega otro mientras haya uno saliendo. */
export async function sendQueued(client: SupabaseClient) {
  const started = Date.now();
  let sent = 0;
  let quick = false;
  while (Date.now() - started < longestRun) {
    const { data, error } = await client.rpc("claim_whatsapp_queue");
    if (error) {
      // Falta instalar 20261228100000_whatsapp_queue_and_credit.sql.
      if (error.code === "PGRST202") return sent;
      throw error;
    }
    const [next] = data as Claimed[];
    if (!next) return sent;
    const { id, kind, ...message } = next;
    const alert = customerAlert(kind, message.body, message.variables);
    const failure = await sendWhatsApp([{ ...message, photo: await alertMedia(alert) }], { campaign: campaigns[kind], template: kind, urgent: true });
    if (!failure) sent += 1;
    const { error: finishError } = await client.rpc("finish_whatsapp", { p_id: id, p_result: !failure ? "sent" : failure === "no_answer" ? "unknown" : "retry" });
    if (finishError) console.error(`No se pudo anotar el mensaje ${id} de la cola.`, finishError);
    const subject = emailed[kind];
    if (subject) await emailToo(client, id, subject, message.body, alert).catch((cause) => console.error(`No salió el correo del aviso ${id}.`, cause));
    quick = kind === "unconfirmed";
    await new Promise((resolve) => setTimeout(resolve, quick ? 5000 : 7000 + Math.random() * 4000));
  }
  // Quedan recordatorios del correo: que otra llamada siga enseguida, sin esperar al próximo minuto.
  if (quick) {
    const { error } = await client.rpc("whatsapp_queue_tick");
    if (error) console.warn("La cola de WhatsApp sigue en el próximo minuto.", error.message);
  }
  return sent;
}
