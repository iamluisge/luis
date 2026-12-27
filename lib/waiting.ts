import type { SupabaseClient } from "@supabase/supabase-js";

/** Solo en el servidor. Los clientes de WhatsApp que llevan demasiado tiempo sin que les contesten, leídos de WhaTicket. */
export const waitingHours = 8;
/** "text": lo primero que quedó sin contestar. "more": cuántos mensajes más mandó después. */
export type WaitingCustomer = { id: string; name: string; phone: string; since: string; text: string; more: number; seller: string | null; code: string | null };

type Ticket = { id: string; isGroup: boolean; userId: string | null; createdAt: string; updatedAt: string; contact: { name: string | null; number: string | null } | null };
type Message = { body: string | null; fromMe: boolean; isNote: boolean; isDeleted: boolean; mediaType: string | null; sentFrom: string | null; createdAt: string };
type Pending = { since: string; text: string; more: number } | null;

const oldest = 30 * 24;
const maxPages = 10;
const refreshEvery = 4 * 60_000;
const media: Record<string, string> = { image: "📷 Foto", audio: "🎤 Nota de voz", ptt: "🎤 Nota de voz", video: "🎬 Video", document: "📄 Documento", application: "📄 Documento", sticker: "Sticker" };

async function read<Result>(path: string): Promise<Result> {
  const response = await fetch(`https://api.whaticket.com/api/v1${path}`, { headers: { Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` }, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  if (!response.ok) throw new Error(`WhaTicket HTTP ${response.status}`);
  return response.json() as Promise<Result>;
}

/** El aviso de «estamos descansando», los flujos y las facturas que salen solas no son una persona contestando. Winky sí atiende. */
const isAnswer = (message: Message) => message.fromMe && !message.isNote && message.sentFrom !== "CHATBOT"
  && !/estamos descansando|horario\s*⏰|gracias por comunicarte/i.test(message.body ?? "")
  && (message.sentFrom !== "api" || (message.body ?? "").includes("Winky"));

const closing = /^((ok|okay|okey|oki|dale|listo|perfecto|excelente|bien|muy bien|esta bien|vale|gracias|muchas|mil|muchisimas|igual|igualmente|a usted|a ti|bendiciones|amen|si gracias|de nada|buenas noches|feliz noche|feliz dia|feliz tarde|mesi|mesi anpil|dako|thanks|thank you|amor|mi amor|mi vida|corazon|linda|reina|jefe|hermano)\s*)+$/;
/** «Ok, gracias 🙏» cierra la conversación: no espera respuesta. */
function closesChat({ body, mediaType }: Message) {
  if (mediaType && mediaType !== "chat" && mediaType !== "sticker") return false;
  const words = (body ?? "").normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^a-z0-9?]+/g, " ").trim();
  return words === "" ? !(body ?? "").includes("?") : closing.test(words);
}

export function pendingOf(messages: Message[]): Pending {
  const sorted = messages.filter((message) => !message.isNote && !message.isDeleted).sort((first, second) => first.createdAt < second.createdAt ? -1 : 1);
  const open = sorted.slice(sorted.findLastIndex(isAnswer) + 1).filter((message) => !message.fromMe && !closesChat(message));
  if (open.length === 0) return null;
  const [first] = open;
  return { since: first.createdAt, text: (first.body?.trim() || media[first.mediaType ?? ""] || "Archivo").slice(0, 200), more: open.length - 1 };
}

async function ticketsWith(status: "open" | "pending") {
  const found: Ticket[] = [];
  let next = "";
  for (let page = 0; page < maxPages; page += 1) {
    const { tickets, hasMore } = await read<{ tickets: Ticket[]; hasMore: boolean }>(`/tickets?status=${status}${next}`);
    found.push(...tickets);
    const last = tickets.at(-1);
    if (!hasMore || !last) break;
    next = `&${new URLSearchParams({ cursorUpdatedAt: last.updatedAt, cursorId: last.id })}`;
  }
  return found;
}

/** Lo ya leído de cada conversación: si no cambió, no se vuelve a pedir. */
const known = new Map<string, { updatedAt: string; pending: Pending }>();
let latest: { at: number; list: Promise<Omit<WaitingCustomer, "code">[]> } | null = null;

async function readWaiting() {
  const [open, pending, { users }] = await Promise.all([ticketsWith("open"), ticketsWith("pending"), read<{ users: { id: string; name: string }[] }>("/users").catch(() => ({ users: [] }))]);
  const limit = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const tickets = [...new Map([...open, ...pending].map((ticket) => [ticket.id, ticket])).values()].filter((ticket) => !ticket.isGroup && ticket.contact?.number && ticket.createdAt < limit(waitingHours) && ticket.updatedAt > limit(oldest));
  const queue = tickets.filter((ticket) => known.get(ticket.id)?.updatedAt !== ticket.updatedAt);
  let failed = 0;
  await Promise.all(Array.from({ length: 10 }, async () => {
    for (let ticket = queue.pop(); ticket; ticket = queue.pop()) {
      try {
        known.set(ticket.id, { updatedAt: ticket.updatedAt, pending: pendingOf((await read<{ messages: Message[] }>(`/tickets/${ticket.id}/messages`)).messages) });
      } catch { failed += 1; }
    }
  }));
  if (failed > 0) console.error(`No se pudieron leer ${failed} conversaciones de WhaTicket.`);
  if (failed > tickets.length / 2) throw new Error("WhaTicket no dejó leer las conversaciones.");
  const current = new Set(tickets.map(({ id }) => id));
  for (const id of known.keys()) if (!current.has(id)) known.delete(id);
  const names = new Map(users.map((user) => [user.id, user.name]));
  return tickets.flatMap((ticket) => {
    const waiting = known.get(ticket.id)?.pending;
    if (!waiting || waiting.since > limit(waitingHours)) return [];
    const number = ticket.contact!.number!.replace(/\D/g, "");
    return [{ id: ticket.id, name: ticket.contact!.name?.trim() || "Sin nombre", phone: /^1\d{10}$/.test(number) ? number.slice(1) : number, ...waiting, seller: names.get(ticket.userId ?? "") ?? null }];
  }).sort((first, second) => first.since < second.since ? -1 : 1);
}

/** "client" lleva la sesión de quien pregunta: solo ve los códigos de cliente que su puesto le deja ver. */
export async function waitingCustomers(client: SupabaseClient, fresh: boolean): Promise<WaitingCustomer[]> {
  if (!latest || Date.now() - latest.at > (fresh ? 15_000 : refreshEvery)) {
    const list = readWaiting();
    latest = { at: Date.now(), list };
    list.catch(() => { if (latest?.list === list) latest = null; });
  }
  const waiting = await latest.list;
  const phones = waiting.map(({ phone }) => phone).filter((phone) => /^\d{10}$/.test(phone));
  const { data, error } = phones.length > 0 ? await client.from("customers").select("code, phone").in("phone", phones) : { data: [], error: null };
  if (error) console.error("No se pudieron buscar los códigos de los clientes que esperan.", error);
  const codes = new Map((data ?? []).map((customer) => [customer.phone as string, customer.code as string]));
  return waiting.map((customer) => ({ ...customer, code: codes.get(customer.phone) ?? null }));
}
