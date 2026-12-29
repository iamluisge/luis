import { Buffer } from "node:buffer";
import { webcrypto } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import type { StoreNetwork } from "@/lib/attendance";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const maxAge = 2 * 60_000;
const errors: Record<string, string> = {
  FACE_UNKNOWN: "No te reconocimos. Ponte de frente, con buena luz, e inténtalo otra vez. Si eres nuevo, el administrador principal debe registrar tu rostro en Empleados.",
  FACE_FAR: "No te reconocimos. Ponte de frente, con buena luz y sin gorra ni lentes, e inténtalo otra vez.",
  TOO_SOON: "Ya quedó marcado hace un momento.",
  FACE_OTHER: "Ese rostro no es el de esta cuenta. Cada quien marca desde su propio usuario.",
  NO_FACE: "Tu rostro todavía no está registrado. Lo registra el administrador principal en Empleados.",
  NOT_STAFF: "Esta cuenta no marca asistencia.",
  DAY_DONE: "Ya tienes todos tus registros de hoy. ¡Hasta mañana!",
};
const fail = (error: string, status: number, already = false, measured?: string) => NextResponse.json({ error, already, measured }, { status });

function connect() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Falta configurar la asistencia.");
  return createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
}
type Client = ReturnType<typeof connect>;

async function findDevice(client: Client, id: unknown) {
  if (typeof id !== "string" || id.length !== 43) return null;
  const { data, error } = await client.rpc("attendance_device", { p_id: id });
  if (error) throw error;
  return data as { key: webcrypto.JsonWebKey; name: string } | null;
}

/** La parte de la dirección que no cambia. La compañía de internet le da a la tienda varias de un mismo grupo, y salta de una a otra: valen los tres primeros números. En las nuevas (IPv6) cada aparato lleva la suya: vale la parte que es de la casa. */
function groupOf(full: string) {
  const address = full.trim().toLowerCase().replace(/^::ffff:(?=\d+\.)/, "");
  if (!address.includes(":")) return address.split(".").slice(0, 3).join(".");
  const [start, end] = address.split("::");
  const first = start ? start.split(":") : [];
  const last = end ? end.split(":") : [];
  const groups = end === undefined ? first : [...first, ...Array<string>(Math.max(0, 8 - first.length - last.length)).fill("0"), ...last];
  return groups.slice(0, 4).map((group) => group.replace(/^0+(?=.)/, "")).join(":");
}

const networkOf = (request: Request) => groupOf(request.headers.get("x-real-ip") ?? request.headers.get("x-forwarded-for")?.split(",")[0] ?? "");

/** Si está en el Wi-Fi de la tienda, en otra conexión, o si todavía no se ha dicho cuál es. */
async function whereIs(client: Client, request: Request): Promise<StoreNetwork> {
  const { data, error } = await client.rpc("store_network");
  if (error) throw error;
  return !data ? "unset" : groupOf(data) === networkOf(request) ? "store" : "other";
}

async function whoIs(client: Client, request: Request) {
  const token = /^Bearer (.+)$/.exec(request.headers.get("authorization") ?? "")?.[1];
  return token ? (await client.auth.getUser(token)).data.user?.id ?? null : null;
}

/** La hora que vale es la de aquí, no la del dispositivo. También dice si está autorizado y si está en la tienda. */
export async function GET(request: Request) {
  try {
    const client = connect();
    const [device, network] = await Promise.all([findDevice(client, new URL(request.url).searchParams.get("device")), whereIs(client, request)]);
    return NextResponse.json({ now: Date.now(), name: device?.name ?? null, network });
  } catch (error) {
    console.error("No se pudo comprobar el dispositivo.", error);
    return fail("No se pudo comprobar este dispositivo.", 500);
  }
}

/** El administrador principal guarda como Wi-Fi de la tienda el que está usando ahora. */
export async function PUT(request: Request) {
  try {
    const client = connect();
    const owner = await whoIs(client, request);
    const network = networkOf(request);
    if (!owner) return fail("Vuelve a entrar con tu usuario.", 401);
    if (!network) return fail("No se pudo ver a qué Wi-Fi estás conectado.", 422);
    const { error } = await client.rpc("save_store_network", { p_owner: owner, p_address: network });
    if (error?.message.includes("OWNER_REQUIRED")) return fail("Solo el administrador principal puede cambiar el Wi-Fi de la tienda.", 403);
    if (error) throw error;
    return NextResponse.json({ network: "store" satisfies StoreNetwork });
  } catch (error) {
    console.error("No se pudo guardar el Wi-Fi de la tienda.", error);
    return fail("No se pudo guardar el Wi-Fi. Inténtalo otra vez.", 500);
  }
}

/** Marca la llegada o la salida, solo con el Wi-Fi de la tienda: desde la cuenta de cada empleado, o con la firma de un dispositivo autorizado. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { payload?: unknown; signature?: unknown } | null;
  if (typeof body?.payload !== "string" || body.payload.length > 100_000) return fail("No se pudo leer lo que se marcó.", 400);
  let mark: { at?: unknown; device?: unknown; descriptor?: unknown; photo?: unknown } | null;
  try {
    mark = JSON.parse(body.payload);
  } catch {
    mark = null;
  }
  const { signature } = body;
  let client: Client;
  let device: Awaited<ReturnType<typeof findDevice>> = null;
  let person: string | null = null;
  try {
    client = connect();
    const [network, found] = await Promise.all([whereIs(client, request), typeof signature === "string" ? findDevice(client, mark?.device) : whoIs(client, request)]);
    if (network !== "store") return fail(network === "unset" ? "El administrador principal todavía no ha guardado el Wi-Fi de la tienda." : "Solo se puede marcar con el Wi-Fi de la tienda.", 403);
    if (typeof found === "string") person = found;
    else device = found;
  } catch (error) {
    console.error("No se pudo comprobar desde dónde se marca.", error);
    return fail("No se pudo comprobar tu conexión. Inténtalo otra vez.", 500);
  }
  const signed = device && await webcrypto.subtle.importKey("jwk", device.key, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
    .then((key) => webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(signature as string, "base64"), Buffer.from(body.payload as string)));
  if (!signed && !person) return fail("Entra con tu usuario para marcar tu asistencia.", 403);

  if (!mark || typeof mark.at !== "number" || !Array.isArray(mark.descriptor) || mark.descriptor.length !== 128 || !mark.descriptor.every(Number.isFinite)
    || typeof mark.photo !== "string" || !mark.photo.startsWith("data:image/jpeg;base64,") || mark.photo.length > 60_000) return fail("No se pudo leer lo que se marcó.", 400);
  if (Math.abs(Date.now() - mark.at) > maxAge) return fail("Pasó mucho tiempo. Inténtalo otra vez.", 400);

  const face = { p_descriptor: mark.descriptor, p_photo: mark.photo };
  const { data: result, error } = await (person ? client.rpc("staff_punch_own", { p_profile: person, ...face }) : client.rpc("staff_punch", face));
  if (error) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo marcar la asistencia.", error);
    // Lo suyo ya estaba marcado: no hay nada que volver a pedirle.
    return fail(known ? errors[known] : "No se pudo marcar. Inténtalo otra vez.", known ? 422 : 500, known === "TOO_SOON" || known === "DAY_DONE", known?.startsWith("FACE_") ? error.details || undefined : undefined);
  }
  return NextResponse.json(result);
}
