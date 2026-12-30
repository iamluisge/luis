import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { groupName, postPhotos, postProblem, postText, type PostProduct } from "@/lib/group-post";
import { findGroup } from "@/lib/group-posts";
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

/** Si el grupo está en WhaTicket, y cuándo escribió alguien por última vez. */
export async function GET(request: Request) {
  try {
    if (!await allowed(request)) return fail("Solo la administración puede publicar.", 403);
    if (!process.env.WHATICKET_TOKEN) return fail("Falta conectar WhaTicket.", 503);
    return NextResponse.json({ group: await findGroup() });
  } catch (cause) {
    console.error("No se pudo buscar el grupo de publicación.", cause);
    return fail("WhaTicket no respondió. Inténtalo otra vez en un momento.", 502);
  }
}

/** Pone en fila los productos elegidos, en el orden en que se eligieron. Los textos y las fotos se arman aquí, con lo que hay guardado en este momento. */
export async function POST(request: Request) {
  try {
    const client = await allowed(request);
    if (!client) return fail("Solo la administración puede publicar.", 403);
    const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
    const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
    if (!url || !serviceKey || !process.env.WHATICKET_TOKEN) return fail("Falta configurar el envío.", 503);
    const { products, left, right } = await request.json().catch(() => ({})) as { products?: unknown; left?: unknown; right?: unknown };
    const isEmoji = (value: unknown): value is string => typeof value === "string" && value.length <= 24;
    if (!Array.isArray(products) || products.length === 0 || products.length > maxProducts || !products.every((id) => typeof id === "string" && /^[0-9a-f-]{36}$/i.test(id)) || !isEmoji(left) || !isEmoji(right)) return fail(`Elige de 1 a ${maxProducts} productos.`, 400);

    const { data, error } = await client.from("inventory_products")
      .select("id, name, retail_price, inventory_variants(color, design, size, stock), inventory_wholesale_tiers(min_quantity, price), inventory_variant_images(color, storage_path, sort_order)")
      .in("id", products).order("sort_order", { foreignTable: "inventory_variant_images" })
      .returns<(PostProduct & { inventory_variant_images: { color: string; storage_path: string }[] })[]>();
    if (error) throw error;
    const rows = products.flatMap((id) => {
      const product = data.find((one) => one.id === id);
      if (!product) return [];
      const photos = postPhotos(product, product.inventory_variant_images);
      if (postProblem(product, photos.length > 0)) return [];
      return [{ product: product.id, name: product.name, photos: photos.map((photo) => client.storage.from("product-images").getPublicUrl(photo.storage_path).data.publicUrl), body: postText(product, { left: left.trim(), right: right.trim() }) }];
    });
    if (rows.length === 0) return fail("Ninguno de esos productos se puede publicar ahora: están agotados o les falta algo.", 409);

    const group = await findGroup();
    if (!group) return fail(`No encontramos el grupo «${groupName}» en WhaTicket.`, 404);
    const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const { data: { user } } = await client.auth.getUser(getAccessToken(request));
    const { data: added, error: queueError } = await service.rpc("queue_group_posts", { p_ticket: group.ticket, p_by: user?.id ?? null, p_rows: rows });
    if (queueError) throw queueError;
    return NextResponse.json({ added, left: products.length - (added as number) });
  } catch (cause) {
    console.error("No se pudo poner la publicación en fila.", cause);
    const code = (cause as { code?: string } | null)?.code;
    return fail(code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261230080000_group_posts.sql." : "No se pudo empezar la publicación. Inténtalo otra vez.", 500);
  }
}
