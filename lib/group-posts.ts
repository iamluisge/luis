import type { SupabaseClient } from "@supabase/supabase-js";
import sharp from "sharp";
import { closingText, groupSearches, isVideo, maxVideoBytes, postGroups, waveSize, type FoundGroup } from "@/lib/group-post";
import { supplyGroups, supplySearches } from "@/lib/supply-groups";
import { uploadPhoto } from "@/lib/whaticket";

/** Solo en el servidor. Publica en el grupo de WhatsApp: la base de datos dice qué toca y lleva la cuenta. */
const api = "https://api.whaticket.com/api/v1";
const headers = () => ({ Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` });
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

type Ticket = { id: string; isGroup: boolean; channel: string; lastReceivedMessageAt: string | null; contact: { name: string } };

async function searchTickets(words: string) {
  const ask = () => fetch(`${api}/tickets?${new URLSearchParams({ searchParam: words })}`, { headers: headers(), signal: AbortSignal.timeout(12_000), cache: "no-store" });
  let response = await ask();
  if (response.status === 429) {
    // Se acabaron las consultas de este minuto: se espera a que WhaTicket las renueve, si da tiempo antes de que Vercel corte.
    const wait = Number(response.headers.get("x-ratelimit-reset")) * 1000 - Date.now() + 1500;
    if (wait > 0 && wait < 40_000) {
      await pause(wait);
      response = await ask();
    }
  }
  if (!response.ok) throw new Error(`WhaTicket HTTP ${response.status}`);
  return (await response.json() as { tickets: Ticket[] }).tickets.filter((ticket) => ticket.isGroup && ticket.channel === "WHATSAPP");
}
/** Los chats de esos grupos en WhaTicket, en el orden en que se publica. Solo se publica en los de la lista. */
export async function findGroups(keys: string[] = postGroups.map(({ key }) => key)): Promise<(FoundGroup & { ticket: string | null })[]> {
  return matchGroups(postGroups.filter(({ key }) => keys.includes(key)).map(({ key, name }) => ({ key, match: name })), groupSearches);
}
export async function findSupplyGroups(keys: string[] = supplyGroups.map(({ key }) => key)) {
  return matchGroups(supplyGroups.filter(({ key }) => keys.includes(key)), supplySearches);
}
async function matchGroups(groups: { key: string; match: RegExp }[], searches: string[]): Promise<(FoundGroup & { ticket: string | null })[]> {
  const tickets = (await Promise.all(searches.map(searchTickets))).flat()
    .sort((one, other) => (other.lastReceivedMessageAt ?? "").localeCompare(one.lastReceivedMessageAt ?? ""));
  return groups.map(({ key, match }) => {
    const found = tickets.find((ticket) => match.test(plain(ticket.contact.name)));
    return { key, ticket: found?.id ?? null, name: found?.contact.name ?? null, lastReceived: found?.lastReceivedMessageAt ?? null };
  });
}

type Send = { state: "send"; id: number; ticket: string; photo: string | null; /** Esa foto y las cuatro que le siguen. */ photos?: string[]; body: string; /** El texto que va pegado a la foto, si no es el del cierre. */ caption?: string; after: string | null };
type Step = { state: "empty" } | { state: "busy" } | Send;
type Result = { result: "sent" | "retry" | "unknown" | "closed" | "rejected" | "photo" | "undelivered"; message?: string };

type Message = { id: string; fromMe: boolean; mediaType: string | null; sentFrom: string | null; ack: number; createdAt: string };

/** Los últimos mensajes del grupo, o null si WhaTicket no contestó. */
async function readChat(ticket: string) {
  const response = await fetch(`${api}/tickets/${ticket}/messages`, { headers: headers(), signal: AbortSignal.timeout(6_000), cache: "no-store" }).catch(() => null);
  if (!response?.ok) return null;
  return ((await response.json().catch(() => null)) as { messages?: Message[] } | null)?.messages ?? null;
}

const isOwnPhoto = (message: Message) => message.fromMe && message.sentFrom === "api" && (message.mediaType === "image" || message.mediaType === "video");

/** Si WhatsApp ya recibió todas las fotos. Hasta entonces el texto no sale. Si WhaTicket las aceptó pero no las muestra en el chat, no hay nada que esperar: se sigue. "failed": WhatsApp la rechazó, y esperar no sirve. */
async function arrived(ticket: string, last: string, until: number): Promise<boolean | "failed"> {
  let isMissing = false;
  let refused = 0;
  for (let tries = 0; tries < 12 && Date.now() < until; tries += 1) {
    const messages = await readChat(ticket);
    const since = Date.now() - 5 * 60_000;
    const photos = messages?.filter((message) => message.id === last || isOwnPhoto(message) && Date.parse(message.createdAt) > since) ?? [];
    if (photos.length > 0 && photos.every(({ ack }) => ack >= 1)) return true;
    // Un número negativo es un fallo. Se mira varias veces, por si WhaTicket todavía lo está intentando.
    refused = photos.some(({ id, ack }) => id === last && ack < 0) ? refused + 1 : 0;
    if (refused >= 5) return "failed";
    if (messages) isMissing = photos.length === 0;
    await pause(1000);
  }
  if (isMissing) console.warn("WhaTicket no muestra en el grupo el último mensaje que aceptó; se sigue con el texto.", last);
  return isMissing;
}

/** Lo que salió después de ese momento, mirando el chat. */
async function findSent(ticket: string, since: number, isPhoto: boolean, until: number) {
  do {
    const fresh = (await readChat(ticket))?.findLast((message) => message.fromMe && message.sentFrom === "api" && Date.parse(message.createdAt) > since && isOwnPhoto(message) === isPhoto);
    if (fresh) return fresh.id;
    await pause(1000);
  } while (Date.now() < until);
  return null;
}

/** La foto como la acepta WhatsApp; el video sale tal como se subió. Null: ya no existe. */
async function readPhoto(photo: string) {
  const response = await fetch(photo, { signal: AbortSignal.timeout(isVideo(photo) ? 20_000 : 10_000) });
  if (!response.ok) {
    if (response.status < 500) return null;
    throw new Error(`La foto no se pudo leer: HTTP ${response.status}`);
  }
  if (isVideo(photo)) {
    const video = Buffer.from(await response.arrayBuffer());
    return video.length > maxVideoBytes ? null : video;
  }
  // WhatsApp no acepta como foto todos los formatos de la tienda.
  return sharp(Buffer.from(await response.arrayBuffer())).rotate().flatten({ background: "#fff" }).resize(1600, 1600, { fit: "inside", withoutEnlargement: true }).jpeg({ quality: 88 }).toBuffer();
}
type Photo = Awaited<ReturnType<typeof readPhoto>>;
/** Las fotos que se van preparando mientras sale la anterior, para mandarlas seguidas. */
type Prepared = { /** Una sola lectura para todos los grupos. */ pictures: Map<string, Promise<Photo>>; /** La clave de cada foto en cada grupo. */ keys: Map<string, Promise<string | null>> };
function prepare(ticket: string, photo: string, { pictures, keys }: Prepared) {
  const name = `${ticket} ${photo}`;
  const known = keys.get(name);
  if (known) return known;
  const reading = pictures.get(photo) ?? readPhoto(photo);
  pictures.set(photo, reading);
  const ready = reading.then((picture) => picture && (isVideo(photo)
    ? uploadPhoto(new Uint8Array(picture).buffer, "video.mp4", "video/mp4", 25_000)
    : uploadPhoto(new Uint8Array(picture).buffer, "producto.jpg", "image/jpeg")));
  // Si falla, se sabrá cuando le toque, y entonces se lee otra vez.
  ready.catch(() => pictures.delete(photo));
  keys.set(name, ready);
  return ready;
}

/** "end": cuándo corta Vercel. */
async function send({ ticket, photo, body, caption: ownCaption, after, photos }: Send, end: number, prepared: Prepared): Promise<Result> {
  let content: { mediaKey: string; body?: string } | { body: string } = { body };
  if (photo) {
    for (const next of photos ?? []) void prepare(ticket, next, prepared).catch(() => undefined);
    try {
      const mediaKey = await prepare(ticket, photo, prepared);
      if (!mediaKey) return { result: "photo" };
      const caption = ownCaption ?? closingText(photo);
      content = { mediaKey, ...(caption ? { body: caption } : {}) };
    } catch (cause) {
      // Hasta aquí no ha salido nada: se puede repetir.
      console.error("No se pudo preparar una foto para el grupo.", cause);
      return { result: "retry" };
    } finally {
      prepared.keys.delete(`${ticket} ${photo}`);
    }
  } else if (after) {
    const there = await arrived(ticket, after, end - 20_000);
    if (there === "failed") return { result: "undelivered" };
    if (!there) return { result: "retry" };
  }

  // Sin tiempo para terminar no se empieza: a medias no se sabría si salió.
  if (end - Date.now() < 16_000) return { result: "retry" };
  const started = Date.now();
  const response = await fetch(`${api}/tickets/${ticket}/messages`, {
    method: "POST", headers: { ...headers(), "Content-Type": "application/json" }, signal: AbortSignal.timeout(Math.min(25_000, end - Date.now() - 8_000)), body: JSON.stringify({ ...content, signMessage: false }),
  }).catch((cause) => { console.error("WhaTicket no respondió al publicar en el grupo.", cause); return null; });
  const answer = await response?.text().catch(() => "") ?? "";
  if (!response || response.status >= 500) {
    // Puede haber salido aunque no contestara: se mira en el grupo.
    const message = await findSent(ticket, started, Boolean(photo), Math.min(Date.now() + 8_000, end - 7_000));
    return message ? { result: "sent", message } : { result: "unknown" };
  }
  if (response.ok) {
    try { return { result: "sent", message: (JSON.parse(answer) as { messages?: { id: string }[] }).messages?.at(-1)?.id }; } catch { return { result: "sent" }; }
  }
  console.error(`WhaTicket no aceptó una publicación: HTTP ${response.status} ${answer.slice(0, 200)}`);
  return { result: response.status === 429 ? "retry" : answer.includes("ERR_REPLY_WINDOW_CLOSED") ? "closed" : "rejected" };
}

/** Manda lo que toca, en orden, hasta que se acabe o falte poco para que Vercel corte la función. Lo que quede sigue en el próximo minuto. */
export async function runGroupPosts(service: SupabaseClient) {
  const until = Date.now() + 38_000;
  const end = Date.now() + 56_000;
  const prepared: Prepared = { pictures: new Map(), keys: new Map() };
  let sent = 0;
  // Cada grupo tiene su propia fila: hasta cinco cosas salen a la vez, nunca dos en el mismo grupo.
  const work = async () => { while (Date.now() < until) {
    const { data, error } = await service.rpc("claim_group_step");
    if (error) throw error;
    const step = data as Step;
    if (step.state === "empty") return;
    if (step.state === "busy") { await pause(200); continue; }
    const { result, message } = await send(step, end, prepared);
    const { error: finishError } = await service.rpc("finish_group_step", { p_id: step.id, p_result: result, p_message: message ?? null });
    if (finishError) throw finishError;
    if (result === "sent") sent += 1;
  } };
  await Promise.all(Array.from({ length: waveSize }, work));
  return sent;
}

/** La mercancía faltante: un mensaje por artículo, la foto con su texto. Cada grupo tiene su fila y salen a la vez. */
export async function runSupply(service: SupabaseClient) {
  const until = Date.now() + 34_000;
  const end = Date.now() + 56_000;
  const prepared: Prepared = { pictures: new Map(), keys: new Map() };
  let sent = 0;
  const work = async () => { while (Date.now() < until) {
    const { data, error } = await service.rpc("claim_supply");
    if (error) throw error;
    const step = data as { state: "empty" | "busy" } | { state: "send"; id: number; ticket: string; photo: string | null; body: string };
    if (step.state === "empty") return;
    if (step.state !== "send") { await pause(400); continue; }
    let { result } = await send({ ...step, caption: step.body, after: null }, end, prepared);
    // Si borraron la foto, el pedido sale igual, solo con el texto.
    if (result === "photo") ({ result } = await send({ ...step, photo: null, after: null }, end, prepared));
    const { error: finishError } = await service.rpc("finish_supply", { p_id: step.id, p_result: result });
    if (finishError) throw finishError;
    if (result === "sent") sent += 1;
  } };
  await Promise.all(Array.from({ length: waveSize }, work));
  return sent;
}
