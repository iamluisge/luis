import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { checkUploaded, repeatedText } from "@/lib/product-prints";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const isText = (value: unknown): value is string => typeof value === "string" && value.length <= 400;
const isPhoto = (value: unknown): value is { path: string; color: string } =>
  typeof value === "object" && value !== null && "path" in value && isText(value.path) && !value.path.includes("..") && "color" in value && isText(value.color);

const problems: Record<string, string> = {
  PHOTOS_CHANGED: "Otra persona cambió las fotos de este producto mientras lo editabas. Cierra, recarga la página y hazlo otra vez.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe. Recarga la página.",
  INVALID_PHOTOS: "Revisa las fotos: debe quedar al menos una, y hasta 8 en cada color.",
};

/** Guarda las fotos de un producto ya registrado, como deben quedar. Las que ya no van se borran. */
export async function PUT(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !client) return fail("Inicia sesión como administrador.", 401);
  if (!url || !serviceKey) return fail("Falta configurar Supabase.", 503);
  try {
    if (!(await isAdmin(client, token))) return fail("Solo la administración puede cambiar las fotos.", 403);
  } catch {
    return fail("No se pudo validar tu cuenta.", 500);
  }

  const body = await request.json().catch(() => null) as { product?: unknown; photos?: unknown; was?: unknown; accepted?: unknown } | null;
  const { product, photos, was } = body ?? {};
  if (!isText(product) || !/^[0-9a-f-]{36}$/i.test(product) || !Array.isArray(photos) || !photos.every(isPhoto) || photos.length < 1 || photos.length > 50 || !Array.isArray(was) || !was.every(isText)) {
    return fail(problems.INVALID_PHOTOS, 400);
  }
  const fresh = photos.map((photo) => photo.path).filter((path) => !was.includes(path));
  if (fresh.some((path) => !path.startsWith(`${product}/`))) return fail(problems.INVALID_PHOTOS, 400);
  if (fresh.length > 0) {
    try {
      const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
      const [repeated] = await checkUploaded(service, fresh, product, body?.accepted);
      if (repeated) return fail(repeatedText(repeated), 409);
    } catch (cause) {
      console.error("No se pudo comprobar si las fotos están en otro producto.", cause);
      return fail("No se pudo comprobar si las fotos ya están en otro producto. Inténtalo otra vez.", 503);
    }
  }

  const { data, error } = await client.rpc("admin_save_product_photos", { p_product: product, p_photos: photos.map(({ path, color }) => ({ path, color })), p_was: was });
  if (error) {
    console.error("No se pudieron guardar las fotos del producto.", error);
    return fail(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261229280000_edit_photos.sql." : problems[error.message] ?? "No se pudieron guardar las fotos. Inténtalo otra vez.", problems[error.message] ? 409 : 500);
  }
  const removed = data as string[];
  if (removed.length > 0) {
    const { error: cleanupError } = await client.storage.from("product-images").remove(removed);
    if (cleanupError) console.error("Las fotos se cambiaron, pero no se borraron los archivos viejos.", cleanupError);
  }
  return NextResponse.json({ ok: true });
}
