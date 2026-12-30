import { createClient, type SupabaseClient } from "@supabase/supabase-js";

/** Solo en el servidor. Los clientes de WhatsApp que llevan demasiado tiempo sin que les contesten, leídos de WhaTicket. */
export const waitingHours = 8;
/** "text": lo primero que quedó sin contestar. "more": cuántos mensajes más mandó después. */
export type WaitingCustomer = { id: string; name: string; phone: string; since: string; text: string; more: number; seller: string | null; code: string | null };

type TicketStatus = "open" | "pending" | "closed";
type Ticket = { id: string; isGroup: boolean; userId: string | null; createdAt: string; updatedAt: string; contact: { name: string | null; number: string | null } | null };
type Message = { body: string | null; fromMe: boolean; isNote: boolean; isDeleted: boolean; mediaType: string | null; sentFrom: string | null; createdAt: string };
type Pending = { since: string; text: string; more: number } | null;

const oldest = 30 * 24;
/** Cerrar una conversación sin contestarle al cliente no lo saca de la lista. */
const closedDays = 7;
/** WhaTicket deja 600 consultas por minuto entre todo el sistema. */
const readsPerRound = 200;
/** Las que se dejan libres para publicar en los grupos, los avisos y Winky. WhaTicket dice en cada respuesta cuántas quedan. */
const reserved = 300;
const maxPages = 10;
const refreshEvery = 4 * 60_000;
const media: Record<string, string> = { image: "📷 Foto", audio: "🎤 Nota de voz", ptt: "🎤 Nota de voz", video: "🎬 Video", document: "📄 Documento", application: "📄 Documento", sticker: "Sticker" };

let remaining = Infinity;
async function read<Result>(path: string): Promise<Result> {
  const response = await fetch(`https://api.whaticket.com/api/v1${path}`, { headers: { Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` }, signal: AbortSignal.timeout(12_000), cache: "no-store" });
  remaining = Number(response.headers.get("x-ratelimit-remaining") ?? Infinity);
  if (!response.ok) throw new Error(`WhaTicket HTTP ${response.status}`);
  return response.json() as Promise<Result>;
}

/** El aviso de «estamos descansando», los flujos y las facturas que salen solas no son una persona contestando. Winky sí atiende. */
const isAnswer = (message: Message) => message.fromMe && !message.isNote && message.sentFrom !== "CHATBOT"
  && !/estamos descansando|horario\s*⏰|gracias por comunicarte/i.test(message.body ?? "")
  && (message.sentFrom !== "api" || (message.body ?? "").includes("Winky"));

const closing = /^((ok|okay|okey|oki|dale|listo|perfecto|excelente|bien|muy bien|esta bien|vale|gracias|muchas|mil|muchisimas|igual|igualmente|a usted|a ti|bendiciones|amen|si+|carino|de nada|buenas noches|feliz noche|feliz dia|feliz tarde|mesi|mesi anpil|dako|thanks|thank you|amor|mi amor|mi vida|corazon|linda|reina|jefe|hermano)\s*)+$/;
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

type Answered = { ticket: string; asked: string; answered: string };
/** Cuánto esperó el cliente cada vez que le contestó una persona. Lo que contesta Winky no cuenta, salvo que haya pedido una representante. */
export function answeredOf(ticket: string, messages: Message[]): Answered[] {
  const sorted = messages.filter((message) => !message.isNote && !message.isDeleted).sort((first, second) => first.createdAt < second.createdAt ? -1 : 1);
  const found: Answered[] = [];
  let asked: Message | null = null;
  // Si la página viene llena, no se sabe cuándo empezó a esperar el primero.
  let known = sorted.length < 20;
  for (const message of sorted) {
    if (!message.fromMe) { if (!closesChat(message)) asked ??= message; continue; }
    if (!isAnswer(message)) continue;
    if (message.sentFrom !== "api") {
      if (asked && known) found.push({ ticket, asked: asked.createdAt, answered: message.createdAt });
      asked = null;
    } else if (!/representante|reprezantan/i.test(asked?.body ?? "")) asked = null;
    known = true;
  }
  return found;
}

/** Va guardando las esperas para decirle al cliente cuánto tarda la representante. Si falla, la lista sale igual. */
async function saveAnswers(answers: Answered[]) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (answers.length === 0 || !url || !key) return;
  const { error } = await createClient(url, key, { auth: { autoRefreshToken: false, persistSession: false } }).rpc("record_representative_answers", { p_answers: answers });
  if (error) console.error("No se pudo guardar cuánto tardan las respuestas.", error);
}

async function ticketsWith(status: TicketStatus, after = "") {
  const found: Ticket[] = [];
  let next = "";
  for (let page = 0; page < maxPages; page += 1) {
    const { tickets, hasMore } = await read<{ tickets: Ticket[]; hasMore: boolean }>(`/tickets?status=${status}${next}`);
    found.push(...tickets);
    const last = tickets.at(-1);
    if (!hasMore || !last || last.updatedAt < after) break;
    next = `&${new URLSearchParams({ cursorUpdatedAt: last.updatedAt, cursorId: last.id })}`;
  }
  return found;
}

/** Lo ya leído de cada conversación: si no cambió, no se vuelve a pedir. */
const known = new Map<string, { updatedAt: string; pending: Pending }>();
type WaitingList = Omit<WaitingCustomer, "code">[];
let latest: { at: number; list: Promise<WaitingList> } | null = null;
/** La última que se pudo leer, por si WhaTicket está ocupado. */
let lastGood: { at: number; list: WaitingList } | null = null;

/** "complete": no quedó ninguna conversación para la próxima vuelta. */
async function readWaiting(): Promise<{ list: WaitingList; complete: boolean }> {
  const limit = (hours: number) => new Date(Date.now() - hours * 3_600_000).toISOString();
  const closedAfter = limit(closedDays * 24);
  const [open, pending, closed, { users }] = await Promise.all([ticketsWith("open"), ticketsWith("pending"), ticketsWith("closed", closedAfter), read<{ users: { id: string; name: string }[] }>("/users").catch(() => ({ users: [] }))]);
  // De las cerradas solo cuenta la última de cada cliente: si volvió a escribir, vale la conversación nueva.
  const newest = new Map<string, Ticket>();
  for (const ticket of [...open, ...pending, ...closed]) {
    const number = ticket.contact?.number ?? "";
    if (ticket.updatedAt > (newest.get(number)?.updatedAt ?? "")) newest.set(number, ticket);
  }
  const unattended = closed.filter((ticket) => ticket.updatedAt > closedAfter && newest.get(ticket.contact?.number ?? "") === ticket);
  const tickets = [...new Map([...unattended, ...open, ...pending].map((ticket) => [ticket.id, ticket])).values()].filter((ticket) => !ticket.isGroup && ticket.contact?.number && ticket.createdAt < limit(waitingHours) && ticket.updatedAt > limit(oldest));
  // Se lee desde el final: primero las abiertas. Lo que no quepa queda para la próxima vuelta.
  const changed = tickets.filter((ticket) => known.get(ticket.id)?.updatedAt !== ticket.updatedAt);
  const queue = changed.slice(-readsPerRound);
  let done = 0;
  let failed = 0;
  const answers: Answered[] = [];
  await Promise.all(Array.from({ length: 10 }, async () => {
    while (remaining > reserved) {
      const ticket = queue.pop();
      if (!ticket) return;
      try {
        const { messages } = await read<{ messages: Message[] }>(`/tickets/${ticket.id}/messages`);
        known.set(ticket.id, { updatedAt: ticket.updatedAt, pending: pendingOf(messages) });
        answers.push(...answeredOf(ticket.id, messages));
        done += 1;
      } catch { failed += 1; }
    }
  }));
  await saveAnswers(answers);
  if (failed > 0) console.error(`No se pudieron leer ${failed} conversaciones de WhaTicket.`);
  if (failed > tickets.length / 2) throw new Error("WhaTicket no dejó leer las conversaciones.");
  const current = new Set(tickets.map(({ id }) => id));
  for (const id of known.keys()) if (!current.has(id)) known.delete(id);
  const names = new Map(users.map((user) => [user.id, user.name]));
  const list = tickets.flatMap((ticket) => {
    const waiting = known.get(ticket.id)?.pending;
    if (!waiting || waiting.since > limit(waitingHours)) return [];
    const number = ticket.contact!.number!.replace(/\D/g, "");
    return [{ id: ticket.id, name: ticket.contact!.name?.trim() || "Sin nombre", phone: /^1\d{10}$/.test(number) ? number.slice(1) : number, ...waiting, seller: names.get(ticket.userId ?? "") ?? null }];
  }).sort((first, second) => first.since < second.since ? -1 : 1);
  return { list, complete: done === changed.length };
}

/** "client" lleva la sesión de quien pregunta: solo ve los códigos de cliente que su puesto le deja ver. */
export async function waitingCustomers(client: SupabaseClient, fresh: boolean): Promise<WaitingCustomer[]> {
  if (!latest || Date.now() - latest.at > (fresh ? 15_000 : refreshEvery)) {
    const round = { at: Date.now(), list: Promise.resolve<WaitingList>([]) };
    // Lo que falta se lee al minuto siguiente, cuando WhaTicket renueva el cupo. Si falló, también: insistir antes lo gasta otra vez.
    const soon = () => { round.at = Date.now() - refreshEvery + 65_000; };
    round.list = readWaiting().then(({ list, complete }) => {
      lastGood = { at: Date.now(), list };
      if (!complete) soon();
      return list;
    }, (cause) => {
      soon();
      if (!lastGood || Date.now() - lastGood.at > 30 * 60_000) throw cause;
      console.warn("WhaTicket está ocupado; se muestra la última lista de clientes que esperan.", cause);
      return lastGood.list;
    });
    latest = round;
  }
  const waiting = await latest.list;
  const phones = waiting.map(({ phone }) => phone).filter((phone) => /^\d{10}$/.test(phone));
  const { data, error } = phones.length > 0 ? await client.from("customers").select("code, phone").in("phone", phones) : { data: [], error: null };
  if (error) console.error("No se pudieron buscar los códigos de los clientes que esperan.", error);
  const codes = new Map((data ?? []).map((customer) => [customer.phone as string, customer.code as string]));
  return waiting.map((customer) => ({ ...customer, code: codes.get(customer.phone) ?? null }));
}
