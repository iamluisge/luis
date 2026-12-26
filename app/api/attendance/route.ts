import { Buffer } from "node:buffer";
import { webcrypto } from "node:crypto";
import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";

export const runtime = "nodejs";
export const dynamic = "force-dynamic";

const maxAge = 2 * 60_000;
const errors: Record<string, string> = {
  FACE_UNKNOWN: "No te reconocimos. Ponte de frente, con buena luz, e inténtalo otra vez. Si eres nuevo, el administrador principal debe registrar tu rostro en Empleados.",
  TOO_SOON: "Ya quedó marcado hace un momento.",
  DAY_DONE: "Ya tienes todos tus registros de hoy. ¡Hasta mañana!",
};
const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

async function findDevice(id: unknown) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) throw new Error("Falta configurar la asistencia.");
  const client = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
  if (typeof id !== "string" || id.length !== 43) return { client, device: null };
  const { data, error } = await client.rpc("attendance_device", { p_id: id });
  if (error) throw error;
  return { client, device: data as { key: webcrypto.JsonWebKey; name: string } | null };
}

/** La hora que vale es la de aquí, no la del dispositivo. También dice si está autorizado. */
export async function GET(request: Request) {
  try {
    const { device } = await findDevice(new URL(request.url).searchParams.get("device"));
    return NextResponse.json({ now: Date.now(), name: device?.name ?? null });
  } catch (error) {
    console.error("No se pudo comprobar el dispositivo.", error);
    return fail("No se pudo comprobar este dispositivo.", 500);
  }
}

/** Marca la llegada o la salida. No hace falta una cuenta abierta: vale la firma de un dispositivo autorizado. */
export async function POST(request: Request) {
  const body = await request.json().catch(() => null) as { payload?: unknown; signature?: unknown } | null;
  if (typeof body?.payload !== "string" || typeof body.signature !== "string" || body.payload.length > 100_000) return fail("No se pudo leer lo que se marcó.", 400);
  let mark: { at?: unknown; device?: unknown; descriptor?: unknown; photo?: unknown } | null;
  try {
    mark = JSON.parse(body.payload);
  } catch {
    mark = null;
  }
  let found: Awaited<ReturnType<typeof findDevice>>;
  try {
    found = await findDevice(mark?.device);
  } catch (error) {
    console.error("No se pudo comprobar el dispositivo.", error);
    return fail("No se pudo comprobar este dispositivo. Inténtalo otra vez.", 500);
  }
  const { client, device } = found;
  const signed = device && await webcrypto.subtle.importKey("jwk", device.key, { name: "ECDSA", namedCurve: "P-256" }, false, ["verify"])
    .then((key) => webcrypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, key, Buffer.from(body.signature as string, "base64"), Buffer.from(body.payload as string)));
  if (!signed) return fail("Solo se puede marcar en un dispositivo autorizado por el administrador principal.", 403);

  if (!mark || typeof mark.at !== "number" || !Array.isArray(mark.descriptor) || mark.descriptor.length !== 128 || !mark.descriptor.every(Number.isFinite)
    || typeof mark.photo !== "string" || !mark.photo.startsWith("data:image/jpeg;base64,") || mark.photo.length > 60_000) return fail("No se pudo leer lo que se marcó.", 400);
  if (Math.abs(Date.now() - mark.at) > maxAge) return fail("Pasó mucho tiempo. Inténtalo otra vez.", 400);

  const { data: result, error } = await client.rpc("staff_punch", { p_descriptor: mark.descriptor, p_photo: mark.photo });
  if (error) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo marcar la asistencia.", error);
    return fail(known ? errors[known] : "No se pudo marcar. Inténtalo otra vez.", known ? 422 : 500);
  }
  return NextResponse.json(result);
}
