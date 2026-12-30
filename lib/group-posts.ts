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

/** Si WhatsApp ya recibió ese mensaje. Hasta que no estén las fotos, el texto no sale. */
async function arrived(ticket: string, message: string) {
  for (let tries = 0; tries < 6; tries += 1) {
    const response = await fetch(`${api}/tickets/${ticket}/messages`, { headers: headers(), signal: AbortSignal.timeout(10_000), cache: "no-store" }).catch(() => null);
    const { messages } = response?.ok ? await response.json() as { messages: { id: string; ack: number }[] } : { messages: [] };
    if ((messages.find(({ id }) => id === message)?.ack ?? 0) >= 1) return true;
    await pause(2000);
  }
  return false;
}

async function send({ ticket, photo, body, after }: Send): Promise<Result> {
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

  const response = await fetch(`${api}/tickets/${ticket}/messages`, {
    method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, signal: AbortSignal.timeout(25_000), body: JSON.stringify({ ...content, signMessage: false }),
  }).catch((cause) => { console.error("WhaTicket no respondió al publicar en el grupo.", cause); return null; });
  if (!response || response.status >= 500) return { result: "unknown" };
  const answer = await response.text();
  if (response.ok) {
    try { return { result: "sent", message: (JSON.parse(answer) as { messages?: { id: string }[] }).messages?.at(-1)?.id }; } catch { return { result: "sent" }; }
  }
  console.error(`WhaTicket no aceptó una publicación: HTTP ${response.status} ${answer.slice(0, 200)}`);
  return { result: response.status === 429 ? "retry" : answer.includes("ERR_REPLY_WINDOW_CLOSED") ? "closed" : "rejected" };
}

/** Manda lo que toca, en orden, hasta que se acabe o falte poco para que Vercel corte la función. Lo que quede sigue en el próximo minuto. */
export async function runGroupPosts(service: SupabaseClient) {
  const until = Date.now() + 38_000;
  let sent = 0;
  while (Date.now() < until) {
    const { data, error } = await service.rpc("claim_group_step");
    if (error) throw error;
    const step = data as Step;
    if (step.state === "empty") break;
    if (step.state === "busy") { await pause(700); continue; }
    const { result, message } = await send(step);
    const { error: finishError } = await service.rpc("finish_group_step", { p_id: step.id, p_result: result, p_message: message ?? null });
    if (finishError) throw finishError;
    if (result === "sent") sent += 1;
  }
  return sent;
}
