import { coverColors } from "@/lib/cover-colors";
import type { OfferKind } from "@/lib/offers";
import { getSupabaseClient } from "@/lib/supabase-server";

type Client = NonNullable<ReturnType<typeof getSupabaseClient>>;

/** Supabase entrega como máximo 1000 filas por consulta. */
export async function readAll<Row, Failure>(page: (from: number, to: number) => PromiseLike<{ data: Row[] | null; error: Failure | null }>) {
  const rows: Row[] = [];
  for (let from = 0; ; from += 1000) {
    const { data, error } = await page(from, from + 999);
    if (error || !data) return { data: null, error };
    rows.push(...data);
    if (data.length < 1000) return { data: rows, error: null };
  }
}

/** Los productos con sus opciones, precios y fotos, más sus etiquetas y su género. Todo a la vez: en fila tardaba el triple. */
export async function readProducts(client: Client) {
  const [{ data, error }, { data: marks, error: marksError }, { data: genders, error: gendersError }] = await Promise.all([readAll((from, to) => client
    .from("inventory_products")
    .select("id, name, description, category, retail_price, is_listed, web_wanted, needs_data, created_at, inventory_variants(id, color, design, size, stock), inventory_wholesale_tiers(min_quantity, price), inventory_variant_images(color, storage_path, sort_order)")
    .order("created_at", { ascending: false })
    .order("name")
    .order("id")
    .order("sort_order", { foreignTable: "inventory_variant_images", ascending: true })
    .range(from, to)),
  client.rpc("product_marks"),
  client.rpc("product_genders")]);
  // Sin estas marcas la tienda funciona igual, solo que sin "Nuevo", "Reservado" ni ofertas.
  if (marksError) console.error("No se pudo saber qué productos son nuevos, están reservados o en oferta.", marksError);
  // Sin el género la tienda usa el de la categoría (Ropa de mujer, Ropa de hombre…).
  if (gendersError) console.error("No se pudo cargar el género de los productos.", gendersError);
  const products = (data ?? []).map((product) => ({
    ...product,
    photos: (product.inventory_variant_images ?? []).map((image) => ({
      color: image.color,
      url: client.storage.from("product-images").getPublicUrl(image.storage_path).data.publicUrl,
      sort_order: image.sort_order,
      // El color leído al subir la foto va al final de su nombre: ...-e3d5b8.jpg
      swatch: image.storage_path.match(/-([0-9a-f]{6})\.\w+$/)?.[1].replace(/^/, "#"),
    })),
  }));
  return { products, error, marks, genders, complete: !marksError && !gendersError, offers: (marks?.offers ?? {}) as Record<string, { price: number; kind: OfferKind; ends_at: string | null }> };
}

/** Lo que ve cualquiera en la tienda. Null si no se pudo cargar. "complete": con todas sus ofertas y etiquetas; si faltan, no se guarda copia. */
export async function publicCatalog() {
  const client = getSupabaseClient();
  if (!client) return null;
  const { products, error, marks, genders, offers, complete } = await readProducts(client);
  if (error) {
    if (error.code === "PGRST205") {
      console.warn("El catálogo dinámico no está disponible; se mostrarán los productos de ejemplo.", error);
      return { products: [], complete: false };
    }
    console.error("No se pudo cargar el inventario.", error);
    return null;
  }
  const newProducts = new Set<string>(marks?.new);
  const hotProducts = new Set<string>(marks?.hot);
  const lowProducts = new Set<string>(marks?.low);
  const fastProducts = new Set<string>(marks?.fast);
  const trendingProducts = new Set<string>(marks?.trending);
  const reservedVariants = new Set<string>(marks?.reserved);
  const listed = products.filter((product) => product.is_listed);
  const covers = coverColors(listed.map(({ id, name, inventory_variants: variants, photos }) => ({ id, name, variants, photos })));
  return { complete, products: listed
    .map((product) => ({
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      gender: genders?.[product.id],
      price: Number(product.retail_price),
      offerPrice: offers[product.id]?.price,
      offerKind: offers[product.id]?.kind,
      offerEndsAt: offers[product.id]?.ends_at ?? undefined,
      isNew: newProducts.has(product.id),
      isHot: hotProducts.has(product.id),
      isLow: lowProducts.has(product.id),
      isFast: fastProducts.has(product.id),
      isTrending: trendingProducts.has(product.id),
      variants: product.inventory_variants.map((variant) => ({ ...variant, reserved: reservedVariants.has(variant.id) })),
      photos: product.photos,
      cover: covers.get(product.id),
    })) };
}
