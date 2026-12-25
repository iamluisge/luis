import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import type { Category } from "@/app/data/products";

export const runtime = "nodejs";

const categories: Category[] = ["Hogar", "Tecnología", "Moda", "Accesorios"];
const tierQuantities = [1, 3, 6, 12];
const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function getSupabaseClient(accessToken?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    ...(accessToken
      ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
      : {}),
  });
}

function getAccessToken(request: NextRequest) {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
}

async function isAdmin(client: NonNullable<ReturnType<typeof getSupabaseClient>>, accessToken: string) {
  const { data: authData, error: authError } = await client.auth.getUser(accessToken);
  if (authError || !authData.user) return false;

  const { data: profile, error } = await client
    .from("profiles")
    .select("role")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (error) {
    console.error("No se pudo validar el rol de inventario.", error);
    throw new Error("No se pudo validar tu cuenta.");
  }
  return profile?.role === "admin";
}

export async function GET(request: NextRequest) {
  const token = getAccessToken(request);
  const client = getSupabaseClient(token);
  if (!client) return jsonError("Falta configurar Supabase.", 503);

  let admin = false;
  if (token) {
    try {
      admin = await isAdmin(client, token);
    } catch {
      return jsonError("No se pudo validar tu cuenta.", 500);
    }
    if (!admin) return jsonError("Solo una administradora puede ver el inventario.", 403);
  }

  const { data, error } = await client
    .from("inventory_products")
    .select("id, name, description, category, retail_price, is_listed, created_at, inventory_variants(color, design, size, stock), inventory_wholesale_tiers(min_quantity, price), inventory_product_costs(cost_price), inventory_variant_images(color, storage_path, sort_order)")
    .order("created_at", { ascending: false })
    .order("sort_order", { foreignTable: "inventory_variant_images", ascending: true });
  if (error) {
    if (!token && error.code === "PGRST205") {
      console.warn("El catálogo dinámico no está disponible; se mostrarán los productos de ejemplo.", error);
      return NextResponse.json({ products: [] });
    }
    console.error("No se pudo cargar el inventario.", error);
    return jsonError("No se pudo cargar el inventario. Verifica que la migración esté aplicada.", 500);
  }

  const productsWithImages = (data ?? []).map((product) => ({
    ...product,
    photos: (product.inventory_variant_images ?? []).map((image) => ({
      color: image.color,
      url: client.storage.from("product-images").getPublicUrl(image.storage_path).data.publicUrl,
      sort_order: image.sort_order,
    })),
  }));

  if (admin) {
    return NextResponse.json({
      products: productsWithImages.map((product) => ({
        ...product,
        cost_price: product.inventory_product_costs?.[0]?.cost_price ?? null,
      })),
    });
  }

  const publicProducts = productsWithImages
    .filter((product) => product.is_listed)
    .map((product) => ({
      id: product.id,
      name: product.name,
      description: product.description,
      category: product.category,
      price: Number(product.retail_price),
      variants: product.inventory_variants,
      photos: product.photos,
    }));
  return NextResponse.json({ products: publicProducts });
}

export async function POST(request: NextRequest) {
  const token = getAccessToken(request);
  if (!token) return jsonError("Inicia sesión como administradora.", 401);

  const client = getSupabaseClient(token);
  if (!client) return jsonError("Falta configurar Supabase.", 503);
  try {
    if (!(await isAdmin(client, token))) return jsonError("Solo una administradora puede registrar productos.", 403);
  } catch {
    return jsonError("No se pudo validar tu cuenta.", 500);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("La solicitud no tiene un formato válido.", 400);
  }
  if (!isRecord(body) || !isRecord(body.product) || !Array.isArray(body.variants) || !Array.isArray(body.tiers) || !Array.isArray(body.images)) {
    return jsonError("Completa los datos del producto, sus existencias y precios.", 400);
  }

  const { id, name, description, category, costPrice, retailPrice, isListed } = body.product;
  if (
    typeof id !== "string" || !uuidPattern.test(id) ||
    typeof name !== "string" || name.trim().length < 2 || name.trim().length > 160 ||
    typeof description !== "string" || description.length > 1000 ||
    typeof category !== "string" || !categories.includes(category as Category) ||
    typeof costPrice !== "number" || !Number.isFinite(costPrice) || costPrice <= 0 ||
    typeof retailPrice !== "number" || !Number.isFinite(retailPrice) || retailPrice <= 0 ||
    typeof isListed !== "boolean" ||
    body.variants.length < 1 || body.variants.length > 250 ||
    body.tiers.length !== tierQuantities.length ||
    body.images.length > 50
  ) {
    return jsonError("Revisa el nombre, la categoría, el precio y las opciones del producto.", 400);
  }
  if (retailPrice < costPrice) {
    return jsonError("El precio de venta debe ser igual o mayor que el costo.", 400);
  }

  const variantRows: { color: string; design: string; size: string; stock: number }[] = [];
  const combinationKeys = new Set<string>();
  for (const variant of body.variants) {
    if (
      !isRecord(variant) ||
      typeof variant.color !== "string" || variant.color.length > 60 ||
      typeof variant.design !== "string" || variant.design.length > 60 ||
      typeof variant.size !== "string" || variant.size.length > 60 ||
      !Number.isSafeInteger(variant.stock) || typeof variant.stock !== "number" || variant.stock < 0
    ) {
      return jsonError("Revisa los colores, diseños, tallas y existencias.", 400);
    }
    const color = variant.color.trim();
    const design = variant.design.trim();
    const size = variant.size.trim();
    const key = `${color.toLocaleLowerCase("es")}\u0000${design.toLocaleLowerCase("es")}\u0000${size.toLocaleLowerCase("es")}`;
    if (combinationKeys.has(key)) return jsonError("Hay una combinación de color y talla repetida.", 400);
    combinationKeys.add(key);
    variantRows.push({ color, design, size, stock: variant.stock });
  }

  const allowedColors = new Set(variantRows.map((variant) => variant.color.toLocaleLowerCase("es")));
  const imageRows: { color: string; storagePath: string; sortOrder: number }[] = [];
  const imageSortKeys = new Set<string>();
  const imageCounts = new Map<string, number>();
  for (const image of body.images) {
    if (
      !isRecord(image) ||
      typeof image.color !== "string" || image.color.length > 60 ||
      typeof image.storagePath !== "string" || !image.storagePath.startsWith(`${id}/`) ||
      image.storagePath.includes("..") ||
      !Number.isSafeInteger(image.sortOrder) || typeof image.sortOrder !== "number" || image.sortOrder < 0 || image.sortOrder >= 50
    ) {
      return jsonError("Revisa las fotos seleccionadas para cada color.", 400);
    }
    const color = image.color.trim();
    if (!allowedColors.has(color.toLocaleLowerCase("es"))) {
      return jsonError("Cada foto debe corresponder a un color registrado en el producto.", 400);
    }
    const normalizedColor = color.toLocaleLowerCase("es");
    const imageSortKey = `${normalizedColor}\u0000${image.sortOrder}`;
    if (imageSortKeys.has(imageSortKey)) return jsonError("El orden de las fotos de un color está repetido.", 400);
    imageSortKeys.add(imageSortKey);
    const imageCount = (imageCounts.get(normalizedColor) ?? 0) + 1;
    if (imageCount > 8) return jsonError("Puedes subir hasta 8 fotos por color.", 400);
    imageCounts.set(normalizedColor, imageCount);
    imageRows.push({ color, storagePath: image.storagePath, sortOrder: image.sortOrder });
  }

  const tierRows: { minQuantity: number; price: number }[] = [];
  for (let index = 0; index < body.tiers.length; index += 1) {
    const tier = body.tiers[index];
    if (
      !isRecord(tier) || tier.minQuantity !== tierQuantities[index] ||
      typeof tier.price !== "number" || !Number.isFinite(tier.price) || tier.price <= 0
    ) {
      return jsonError("Completa los cuatro precios por mayor para 1, 3, 6 y 12 unidades.", 400);
    }
    if (tier.price < costPrice) {
      return jsonError("Ningún precio de venta, incluido el precio por mayor, puede ser menor que el costo.", 400);
    }
    tierRows.push({ minQuantity: tierQuantities[index], price: tier.price });
  }

  const { data, error } = await client.rpc("admin_create_inventory_product", {
    p_product: {
      id,
      name: name.trim(),
      description: description.trim(),
      category,
      costPrice,
      retailPrice,
      isListed,
    },
    p_variants: variantRows,
    p_tiers: tierRows,
    p_images: imageRows,
  });
  if (error) {
    console.error("No se pudo guardar el producto del inventario.", error);
    const message = error.code === "42883"
      ? "Falta aplicar la migración del inventario en Supabase."
      : error.code === "42501"
        ? "Solo una administradora puede registrar productos."
        : error.code === "22023"
          ? "Revisa los precios y las opciones del producto; el precio de venta no puede ser menor que el costo."
        : "No se pudo guardar el producto. Revisa la configuración de Supabase.";
    return jsonError(message, error.code === "42501" ? 403 : 500);
  }

  return NextResponse.json({ id: data }, { status: 201 });
}
