import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { categories } from "@/app/data/products";
import { checkUploaded, repeatedText } from "@/lib/product-prints";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status: number, code?: string) => NextResponse.json({ error, code }, { status });
const isText = (value: unknown, max = 400): value is string => typeof value === "string" && value.length <= max;
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const uuid = /^[0-9a-f-]{36}$/i;
const isPhoto = (value: unknown): value is { path: string; color: string } => isRecord(value) && isText(value.path) && !value.path.includes("..") && isText(value.color, 60);
type Variant = { id?: string; color: string; design: string; size: string; stock: number; was?: number };
const isVariant = (value: unknown): value is Variant => isRecord(value) && isText(value.color, 60) && isText(value.design, 60) && isText(value.size, 60)
  // Solo las que ya estaban traen cantidad, y es la misma: aquí no se cambian existencias.
  && (value.id === undefined ? value.stock === 0 : isText(value.id) && uuid.test(value.id) && Number.isSafeInteger(value.stock) && value.stock === value.was);

const problems: Record<string, string> = {
  PHOTOS_CHANGED: "Otra persona cambió las fotos de este producto mientras lo editabas. Cierra, recarga la página y hazlo otra vez.",
  STOCK_CHANGED: "Se vendió o llegó mercancía de este producto mientras lo editabas. Cierra, recarga la página y hazlo otra vez.",
  VARIANT_HAS_HISTORY: "Una de las opciones que había ya tiene compras o ventas, y hace falta para las facturas. Dinos abajo cuál es ahora.",
  INVALID_VARIANTS: "Revisa los colores, diseños y tallas: no puede haber dos iguales.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe. Recarga la página.",
  INVALID_PHOTOS: "Revisa las fotos: cada color o diseño debe tener al menos una, y hasta 8.",
};

/** Cambia todas las fotos de un producto ya guardado, con sus opciones, descripción y categoría. Las viejas se borran al final. */
export async function POST(request: Request) {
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

  const body: unknown = await request.json().catch(() => null);
  if (!isRecord(body)) return fail(problems.INVALID_PHOTOS, 400);
  const { product, photos, variants, was, description, category } = body;
  if (!isText(product) || !uuid.test(product) || !Array.isArray(photos) || !photos.every(isPhoto) || photos.length < 1 || photos.length > 50
    || photos.some((photo) => !photo.path.startsWith(`${product}/`)) || !Array.isArray(was) || !was.every((path) => isText(path))) return fail(problems.INVALID_PHOTOS, 400);
  if (!Array.isArray(variants) || !variants.every(isVariant) || variants.length < 1 || variants.length > 300) return fail(problems.INVALID_VARIANTS, 400);
  if (!isText(description, 1000) || !categories.some((item) => item === category)) return fail("Revisa la descripción y la categoría.", 400);
  try {
    const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const [repeated] = await checkUploaded(service, photos.map((photo) => photo.path), product, body.accepted);
    if (repeated) return fail(repeatedText(repeated), 409);
  } catch (cause) {
    console.error("No se pudo comprobar si las fotos están en otro producto.", cause);
    return fail("No se pudo comprobar si las fotos ya están en otro producto. Inténtalo otra vez.", 503);
  }

  const { data, error } = await client.rpc("admin_redo_product_photos", {
    p_product: product,
    p_variants: variants.map(({ id, color, design, size, stock, was: seen }) => ({ id, color, design, size, stock, was: seen })),
    p_photos: photos.map(({ path, color }) => ({ path, color })),
    p_was: was,
    p_description: description.trim(),
    p_category: category,
  });
  if (error) {
    console.error("No se pudieron reemplazar las fotos del producto.", error);
    return fail(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20270101020000_redo_photos.sql." : problems[error.message] ?? "No se pudo guardar. El producto se quedó como estaba: inténtalo otra vez.", problems[error.message] ? 409 : 500, problems[error.message] ? error.message : undefined);
  }
  const removed = data as string[];
  if (removed.length > 0) {
    const { error: cleanupError } = await client.storage.from("product-images").remove(removed);
    if (cleanupError) console.error("Las fotos se cambiaron, pero no se borraron los archivos viejos.", cleanupError);
  }
  return NextResponse.json({ ok: true });
}
