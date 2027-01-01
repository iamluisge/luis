import type { SupabaseClient } from "@supabase/supabase-js";
import { emailAccount, hasEmail } from "@/lib/email";
import { sendWhatsApp } from "@/lib/whaticket";

/** Solo en el servidor. Los avisos salen uno cada 2 minutos, y las ubicaciones, 5 cada 5 minutos: la base de datos lleva la cuenta y el turno. */
type Kind = "due" | "route" | "inactive" | "price" | "location" | "cancelled" | "reactivated" | "stock" | "strike";
export type QueuedMessage = { kind: Kind; order_id?: string; customer_id?: string; phone: string; name: string; body: string; variables: string[]; queued_by?: string };
type Claimed = { id: number; kind: Kind; phone: string; name: string; body: string; variables: string[] };
const campaigns: Record<Kind, string> = { due: "Apartados por vencer", route: "Rutas de hoy", inactive: "Clientes sin comprar", price: "Cambios de precio", location: "Ubicaciones para entrega", cancelled: "Códigos cancelados", reactivated: "Códigos reactivados", stock: "Apartados agotados", strike: "Pedidos cancelados" };

/** Los pone en fila y devuelve cuántos entraron; quien ya estaba en ella no se repite. "client" usa la clave de servicio. */
export async function queueWhatsApp(client: SupabaseClient, messages: QueuedMessage[]) {
  const { data, error } = await client.rpc("queue_whatsapp", { p_rows: messages });
  if (error) throw error;
  return data as number;
}

/** Los avisos que, a quien tiene cuenta en la página, también le llegan por correo, con su asunto. */
const emailed: Partial<Record<Kind, string>> = { stock: "Retiramos algo de tu apartado", strike: "Cancelamos tu pedido", cancelled: "Tu código fue cancelado" };

/** Con la misma clave no sale dos veces. */
async function emailToo(client: SupabaseClient, id: number, subject: string, body: string) {
  if (!hasEmail()) return;
  const { data, error } = await client.rpc("queue_line_account", { p_id: id });
  // Falta instalar 20261231050000_removal_notices.sql.
  if (error) { if (error.code !== "PGRST202") throw error; return; }
  if (data) await emailAccount(client, data as string, `apartado-${id}`, subject, body.replaceAll("*", ""));
}

/** Lo que puede durar un grupo antes de que Vercel corte la función. Lo que falte sigue en el próximo minuto. */
const longestRun = 38_000;

/** Manda el que toca y, cuando ese salió, espera unos segundos y pide el siguiente, como los escribiría una persona. La base de datos no entrega otro mientras haya uno saliendo. */
export async function sendQueued(client: SupabaseClient) {
  const started = Date.now();
  let sent = 0;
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
    const failure = await sendWhatsApp([message], { campaign: campaigns[kind], template: kind, urgent: true });
    if (!failure) sent += 1;
    const { error: finishError } = await client.rpc("finish_whatsapp", { p_id: id, p_result: !failure ? "sent" : failure === "no_answer" ? "unknown" : "retry" });
    if (finishError) console.error(`No se pudo anotar el mensaje ${id} de la cola.`, finishError);
    const subject = emailed[kind];
    if (subject) await emailToo(client, id, subject, message.body).catch((cause) => console.error(`No salió el correo del aviso ${id}.`, cause));
    await new Promise((resolve) => setTimeout(resolve, 7000 + Math.random() * 4000));
  }
  return sent;
}
