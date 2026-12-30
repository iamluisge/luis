import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { groupName } from "@/lib/group-post";
import { uploadPhoto } from "@/lib/whaticket";

/** Solo en el servidor. Publica en el grupo de WhatsApp: la base de datos dice qué toca y lleva la cuenta. */
const api = "https://api.whaticket.com/api/v1";
const headers = () => ({ Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

type Ticket = { id: string; isGroup: boolean; channel: string; lastReceivedMessageAt: string | null; contact: { name: string } };

/** El chat del grupo, o null si WhaTicket no lo tiene. Solo se publica en ese. */
export async function findGroup() {
  const response = await fetch(`${api}/tickets?${new URLSearchParams({ searchParam: groupName })}`, { headers: headers(), signal: AbortSignal.timeout(15_000), cache: "no-store" });
  if (!response.ok) throw new Error(`WhaTicket HTTP ${response.status}`);
  const { tickets } = await response.json() as { tickets: Ticket[] };
  const found = tickets.find((ticket) => ticket.isGroup && ticket.channel === "WHATSAPP" && plain(ticket.contact.name) === plain(groupName));
  return found ? { ticket: found.id, name: found.contact.name, lastReceived: found.lastReceivedMessageAt } : null;
}

type Send = { state: "send"; id: number; ticket: string; photo: string | null; body: string; after: string | null };
type Step = { state: "empty" } | { state: "busy" } | Send;
type Result = { result: "sent" | "retry" | "unknown" | "closed" | "rejected" | "photo"; message?: string };

type Message = { id: string; fromMe: boolean; mediaType: string | null; sentFrom: string | null; ack: number };

/** Los últimos mensajes del grupo, o null si WhaTicket no contestó. */
async function readChat(ticket: string) {
  const response = await fetch(`${api}/tickets/${ticket}/messages`, { headers: headers(), signal: AbortSignal.timeout(6_000), cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json().catch(() => null)) as { messages?: Message[] } | null)?.messages ?? null;
}

/** Si WhatsApp ya recibió ese mensaje. Hasta que no estén las fotos, el texto no sale. Si WhaTicket lo aceptó pero no lo muestra en el chat, no hay nada que esperar: se sigue. */
async function arrived(ticket: string, message: string) {
  let isMissing = false;
  for (let tries = 0; tries < 6; tries += 1) {
    const messages = await readChat(ticket);
    const found = messages?.find(({ id }) => id === message);
    if (found && found.ack >= 1) return true;
    if (messages) isMissing = !found;
    await pause(2000);
  }
  if (isMissing) console.warn("WhaTicket no muestra en el grupo el último mensaje que aceptó; se sigue con el texto.", message);
  return isMissing;
}

/** El mensaje que acaba de salir, mirando el chat: el que no estaba antes. */
async function findNew(ticket: string, before: Set<string>, isPhoto: boolean, until: number) {
  do {
    const fresh = (await readChat(ticket))?.findLast((message) => message.fromMe && message.sentFrom === "api" && !before.has(message.id) && (message.mediaType === "image") === isPhoto);
    if (fresh) return fresh.id;
    await pause(1000);
  } while (Date.now() < until);
  return null;
}

/** "end": cuándo corta Vercel. */
async function send({ ticket, photo, body, after }: Send, end: number): Promise<Result> {
  let content: { mediaKey: string } | { body: string } = { body };
  if (photo) {
    try {
      const response = await fetch(photo, { signal: AbortSignal.timeout(10_000) });
      if (!response.ok) return { result: response.status < 500 ? "photo" : "retry" };
      // WhatsApp no acepta como foto todos los formatos de la tienda.
      const picture = await sharp(Buffer.from(await response.arrayBuffer())).rotate().flatten({ background: "#fff" }).resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
      content = { mediaKey: await uploadPhoto(new Uint8Array(picture).buffer, "producto.jpg", "image/jpeg") };
    } catch (cause) {
      // Hasta aquí no ha salido nada: se puede repetir.
      console.error("No se pudo preparar una foto para el grupo.", cause);
      return { result: "retry" };
    }
  } else if (after && !await arrived(ticket, after)) return { result: "retry" };

  const before = await readChat(ticket);
  // Sin tiempo para terminar no se empieza: a medias no se sabría si salió.
  if (!before || end - Date.now() < 16_000) return { result: "retry" };
  const known = new Set(before.map(({ id }) => id));
  const response = await fetch(`${api}/tickets/${ticket}/messages`, {
    method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, signal: AbortSignal.timeout(Math.min(25_000, end - Date.now() - 8_000)), body: JSON.stringify({ ...content, signMessage: false }),
  }).catch((cause) => { console.error("WhaTicket no respondió al publicar en el grupo.", cause); return null; });
  const answer = await response?.text().catch(() => "") ?? "";
  if (!response || response.status >= 500) {
    // Puede haber salido aunque no contestara: se mira en el grupo.
    const message = await findNew(ticket, known, Boolean(photo), Math.min(Date.now() + 8_000, end - 7_000));
    return message ? { result: "sent", message } : { result: "unknown" };
  }
  if (response.ok) {
    // El identificador que cuenta es el que muestra el chat, que puede no ser el de la respuesta.
    let message = await findNew(ticket, known, Boolean(photo), Math.min(Date.now() + 3_000, end - 7_000)) ?? undefined;
    if (!message) try { message = (JSON.parse(answer) as { messages?: { id: string }[] }).messages?.at(-1)?.id; } catch { /* Se sigue sin él. */ }
    return { result: "sent", message };
  }
  console.error(`WhaTicket no aceptó una publicación: HTTP ${response.status} ${answer.slice(0, 200)}`);
  return { result: response.status === 429 ? "retry" : answer.includes("ERR_REPLY_WINDOW_CLOSED") ? "closed" : "rejected" };
}

/** Manda lo que toca, en orden, hasta que se acabe o falte poco para que Vercel corte la función. Lo que quede sigue en el próximo minuto. */
export async function runGroupPosts(service: SupabaseClient) {
  const until = Date.now() + 30_000;
  const end = Date.now() + 56_000;
  let sent = 0;
  while (Date.now() < until) {
    const { data, error } = await service.rpc("claim_group_step");
    if (error) throw error;
    const step = data as Step;
    if (step.state === "empty") break;
    if (step.state === "busy") { await pause(700); continue; }
    const { result, message } = await send(step, end);
    const { error: finishError } = await service.rpc("finish_group_step", { p_id: step.id, p_result: result, p_message: message ?? null });
    if (finishError) throw finishError;
    if (result === "sent") sent += 1;
  }
  return sent;
}
