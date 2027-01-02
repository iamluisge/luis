import { createHash } from "node:crypto";
import { readFile } from "node:fs/promises";
import { basename, join } from "node:path";
import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { canPost, closingMessages, closingName, groupPhotoBucket, isVideo, maxMessage, maxMessagePhotos, postGroups, postPhotos, postProblem, postText, type PostProduct } from "@/lib/group-post";
import { findGroups } from "@/lib/group-posts";
import type { WholesaleOffers } from "@/lib/offers";
import { wholesaleMinimum } from "@/lib/store-rules";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });
const maxProducts = 100;

async function allowed(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  return token && client && await isAdmin(client, token) ? client : null;
}

/** Qué grupos están en WhaTicket, y cuándo escribió alguien por última vez. */
export async function GET(request: Request) {
  try {
    if (!await allowed(request)) return fail("Solo la administración puede publicar.", 403);
    if (!process.env.WHATICKET_TOKEN) return fail("Falta conectar WhaTicket.", 503);
    return NextResponse.json({ groups: (await findGroups()).map(({ key, name, lastReceived }) => ({ key, name, lastReceived })) });
  } catch (cause) {
    console.error("No se pudo buscar los grupos de publicación.", cause);
    return fail("WhaTicket no respondió. Inténtalo otra vez en un momento.", 502);
  }
}

type Row = { product: string | null; name: string; photos: string[]; body: string };
/** Un mensaje escrito a mano. Solo lleva las fotos y el video que subió la misma persona. Null: no es válido. */
function messageRow(client: SupabaseClient, user: string, message: unknown): Row | null {
  const { body, photos } = (message ?? {}) as { body?: unknown; photos?: unknown };
  if (typeof body !== "string" || body.length > maxMessage || !Array.isArray(photos) || photos.length > maxMessagePhotos || !body.trim() && photos.length === 0) return null;
  if (!photos.every((path) => typeof path === "string" && /^[0-9a-f-]{36}\/[0-9a-f-]{36}\.(jpg|mp4)$/.test(path) && path.startsWith(`${user}/`))) return null;
  const videos = photos.filter(isVideo).length;
  if (videos > 1) return null;
  return { product: null, name: body.trim().replace(/\s+/g, " ").slice(0, 60) || (videos > 0 ? "Video" : "Fotos"), photos: (photos as string[]).map((path) => client.storage.from(groupPhotoBucket).getPublicUrl(path).data.publicUrl), body: body.trim() };
}

/**
 * El cierre. El texto va vacío: sale pegado a cada foto (closingText).
 * Las fotos se guardan aparte al ponerlo en la fila: así salen las de donde se envió, aunque sea la computadora de trabajo y todavía no estén publicadas.
 */
const closingRows = (client: SupabaseClient, user: string): Promise<Row[]> => Promise.all(closingMessages.map(async ({ photo }, index) => {
  const picture = await readFile(join(process.cwd(), "public", "grupos", basename(photo)));
  // Cada versión de la foto tiene su dirección: al cambiarla no sale la de antes.
  const path = `${user}/${createHash("sha256").update(picture).digest("hex").slice(0, 16)}${photo}`;
  const storage = client.storage.from(groupPhotoBucket);
  const { error } = await storage.upload(path, picture, { contentType: "image/jpeg" });
  if (error && !/exists|duplicate/i.test(error.message)) throw error;
  return { product: null, name: `${closingName} ${index + 1}`, photos: [storage.getPublicUrl(path).data.publicUrl], body: "" };
}));

/** Los productos que se pueden publicar ahora mismo, en el mismo orden. */
async function productRows(client: SupabaseClient, products: string[], left: string, right: string): Promise<Row[]> {
  const [{ data, error }, { data: prices, error: pricesError }] = await Promise.all([client.from("inventory_products")
    .select("id, name, retail_price, app_blocked, inventory_variants(color, design, size, stock), inventory_wholesale_tiers(min_quantity, price), inventory_variant_images(color, storage_path, sort_order)")
    .in("id", products).order("sort_order", { foreignTable: "inventory_variant_images" })
    .returns<(PostProduct & { inventory_variant_images: { color: string; storage_path: string }[] })[]>(), client.rpc("customer_prices", { p_units: wholesaleMinimum })]);
  if (error || pricesError) throw error ?? pricesError;
  const offers = (prices.offers ?? {}) as WholesaleOffers;
  return products.flatMap((id) => {
    const found = data.find((one) => one.id === id);
    if (!found) return [];
    const product = { ...found, wholesale_offer_price: offers[id]?.price ?? null };
    const photos = postPhotos(product, product.inventory_variant_images);
    if (postProblem(product, photos.length > 0)) return [];
    return [{ product: product.id, name: product.name, photos: photos.map((photo) => client.storage.from("product-images").getPublicUrl(photo.storage_path).data.publicUrl), body: postText(product, { left: left.trim(), right: right.trim() }) }];
  });
}

/** Pone en fila los productos elegidos o un mensaje, en el orden en que se eligieron. Los textos y las fotos se arman aquí, con lo que hay guardado en este momento. */
export async function POST(request: Request) {
  try {
    const client = await allowed(request);
    if (!client) return fail("Solo la administración puede publicar.", 403);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey || !process.env.WHATICKET_TOKEN) return fail("Falta configurar el envío.", 503);
    const { products, groups, message, closing, left, right } = await request.json().catch(() => ({})) as { products?: unknown; groups?: unknown; message?: unknown; /** "true" con productos: el cierre sale después del último. Sin productos: sale solo. */ closing?: unknown; left?: unknown; right?: unknown };
    if (!Array.isArray(groups) || groups.length === 0 || !groups.every((key) => postGroups.some((one) => one.key === key))) return fail("Elige al menos un grupo.", 400);
    const { data: { user } } = await client.auth.getUser(getAccessToken(request));
    if (!user) return fail("Inicia sesión otra vez.", 401);
    let rows: Row[];
    if (message !== undefined) {
      const row = messageRow(client, user.id, message);
      if (!row) return fail("Escribe un mensaje, o sube una foto o un video.", 400);
      rows = [row];
    } else if (closing === true && products === undefined) {
      rows = await closingRows(client, user.id);
    } else {
      const isEmoji = (value: unknown): value is string => typeof value === "string" && value.length <= 24;
      if (!Array.isArray(products) || products.length === 0 || products.length > maxProducts || !products.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) || !isEmoji(left) || !isEmoji(right)) return fail(`Elige de 1 a ${maxProducts} productos.`, 400);
      rows = await productRows(client, products, left, right);
      if (rows.length === 0) return fail("Ninguno de esos productos se puede publicar ahora: están agotados o les falta algo.", 409);
      if (closing === true) rows.push(...await closingRows(client, user.id));
    }

    const found = await findGroups(groups);
    const shut = found.find((group) => !canPost(group));
    if (shut) return fail(`Ahora mismo no se puede publicar en «${shut.name ?? postGroups.find(({ key }) => key === shut.key)!.short}». Recarga la página para ver por qué.`, 409);
    const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: added, error: queueError } = await service.rpc("queue_group_posts_waves", { p_groups: found.map(({ ticket, name }) => ({ ticket, name })), p_by: user.id, p_rows: rows });
    if (queueError) throw queueError;
    return NextResponse.json({ added, left: (message !== undefined ? 1 : (Array.isArray(products) ? products.length : 0) + (closing === true ? closingMessages.length : 0)) * found.length - (added as number) });
  } catch (cause) {
    console.error("No se pudo poner la publicación en fila.", cause);
    const code = (cause as { code?: string } | null)?.code;
    return fail(code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261230220000_group_posts_waves.sql." : "No se pudo empezar la publicación. Inténtalo otra vez.", 500);
  }
}
