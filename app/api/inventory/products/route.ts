import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";
import { categories, type Category } from "@/app/data/products";
import { readBlocked } from "@/lib/app-blocked-list";
import { publicCatalog, readAll, readProducts } from "@/lib/public-catalog";
import { checkUploaded, repeatedText } from "@/lib/product-prints";
import { isSeason } from "@/lib/seasons";
import { wholesaleMinimum } from "@/lib/store-rules";
import { isGender } from "@/lib/store-sections";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export async function GET(request: NextRequest) {
  const token = getAccessToken(request);
  if (!token) {
    const catalog = await publicCatalog();
    return catalog ? NextResponse.json({ products: catalog.products }) : jsonError("No se pudo cargar el inventario.", 500);
  }
  const client = getSupabaseClient(token);
  if (!client) return jsonError("Falta configurar Supabase.", 503);

  // El permiso se comprueba a la vez que se carga, para no esperar dos veces. A quien no es administrador no se le entrega nada, y la base de datos tampoco le da los costos.
  const [admin, { products, error, genders, offers }, { data: costs, error: costsError }, { data: seasons, error: seasonsError }, { data: wholesale, error: wholesaleError }, blocked] = await Promise.all([
    isAdmin(client, token).catch(() => null),
    readProducts(client),
    readAll((from, to) => client
      .from("inventory_product_costs")
      .select("product_id, cost_price, supplier_id, suppliers(name)")
      .order("product_id")
      .range(from, to)
      .returns<{ product_id: string; cost_price: number; supplier_id: string | null; suppliers: { name: string } | null }[]>()),
    client.rpc("product_seasons"),
    client.rpc("customer_prices", { p_units: wholesaleMinimum }),
    readBlocked(client),
  ]);
  if (admin === null) return jsonError("No se pudo validar tu cuenta.", 500);
  if (!admin) return jsonError("Solo una administradora puede ver el inventario.", 403);
  if (error || costsError || !costs) {
    console.error("No se pudo cargar el inventario.", error ?? costsError);
    return jsonError("No se pudo cargar el inventario. Verifica que la migración esté aplicada.", 500);
  }
  if (wholesaleError) console.error("No se pudieron cargar las ofertas al por mayor.", wholesaleError);
  if (seasonsError) console.error("No se pudieron cargar las temporadas de los productos.", seasonsError);
  const outOfApp = new Set(blocked?.map((product) => product.id));
  const costByProduct = new Map(costs.map((cost) => [cost.product_id, cost]));
  return NextResponse.json({
    hiddenSeasons: seasons?.hidden ?? [],
    products: products.map((product) => ({
      ...product,
      cost_price: costByProduct.get(product.id)?.cost_price ?? null,
      gender: genders?.[product.id] ?? null,
      season: seasons?.products?.[product.id] ?? null,
      app_blocked: outOfApp.has(product.id),
      offer_price: offers[product.id]?.price ?? null,
      wholesale_offer_price: wholesale?.offers?.[product.id]?.price ?? null,
      supplier_id: costByProduct.get(product.id)?.supplier_id ?? null,
      supplier: costByProduct.get(product.id)?.suppliers?.name ?? null,
    })),
  });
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
  if (!isRecord(body) || !isRecord(body.product) || !Array.isArray(body.variants) || !Array.isArray(body.images)) {
    return jsonError("Completa los datos del producto y sus opciones.", 400);
  }

  const { id, name, description, category, supplierId, costPrice, showOnWeb, appBlocked, gender, season } = body.product;
  if (
    typeof id !== "string" || !uuidPattern.test(id) ||
    typeof name !== "string" || name.trim().length < 2 || name.trim().length > 160 ||
    typeof description !== "string" || description.length > 1000 ||
    typeof category !== "string" || !categories.includes(category as Category) ||
    typeof showOnWeb !== "boolean" ||
    typeof costPrice !== "number" || !Number.isFinite(costPrice) || costPrice <= 0 ||
    body.variants.length < 1 || body.variants.length > 250 ||
    body.images.length < 1 || body.images.length > 50
  ) {
    return jsonError("Revisa el nombre, la categoría, el costo, las fotos y las opciones del producto.", 400);
  }
  if (!isGender(gender)) return jsonError("Elige el género del artículo.", 400);
  if (season && !isSeason(season)) return jsonError("Elige la temporada del artículo.", 400);
  if (typeof supplierId !== "string" || !uuidPattern.test(supplierId)) {
    return jsonError("Elige el suplidor del producto.", 400);
  }

  const variantRows: { color: string; design: string; size: string; stock: 0 }[] = [];
  const combinationKeys = new Set<string>();
  for (const variant of body.variants) {
    if (
      !isRecord(variant) ||
      typeof variant.color !== "string" || variant.color.length > 60 ||
      typeof variant.design !== "string" || variant.design.length > 60 ||
      typeof variant.size !== "string" || variant.size.length > 60
    ) {
      return jsonError("Revisa los colores, diseños y tallas.", 400);
    }
    const color = variant.color.trim();
    const design = variant.design.trim();
    const size = variant.size.trim();
    const key = `${color.toLocaleLowerCase("es")}\u0000${design.toLocaleLowerCase("es")}\u0000${size.toLocaleLowerCase("es")}`;
    if (combinationKeys.has(key)) return jsonError("Hay una combinación de color y talla repetida.", 400);
    combinationKeys.add(key);
    // Las existencias entran con las compras.
    variantRows.push({ color, design, size, stock: 0 });
  }

  // Cada color debe tener todas las tallas y todos los diseños: nada a medias.
  let expected = 1;
  for (const option of ["color", "design", "size"] as const) {
    const values = new Set(variantRows.map((variant) => variant[option].toLocaleLowerCase("es")));
    if (values.has("") && values.size > 1) return jsonError("Completa el color, la talla y el diseño en todas las opciones.", 400);
    expected *= values.size;
  }
  if (expected !== variantRows.length) return jsonError("Falta alguna combinación de color, talla o diseño.", 400);

  // Las fotos van por color; si el producto no viene por color, por diseño.
  const allowedColors = new Set(variantRows.map((variant) => (variant.color || variant.design).toLocaleLowerCase("es")));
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
      return jsonError("Cada foto debe corresponder a un color o diseño del producto.", 400);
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

  if (imageCounts.size !== allowedColors.size) return jsonError("Cada color o diseño debe tener al menos una foto.", 400);

  // La misma imagen no entra en dos productos sin que alguien lo acepte.
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (serviceKey) {
    try {
      const service = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
      const [repeated] = await checkUploaded(service, imageRows.map((image) => image.storagePath), id, body.accepted);
      if (repeated) return NextResponse.json({ error: repeatedText(repeated), repeated }, { status: 409 });
    } catch (cause) {
      console.error("No se pudo comprobar si las fotos están en otro producto.", cause);
      return jsonError("No se pudo comprobar si las fotos ya están en otro producto. Inténtalo otra vez.", 503);
    }
  }

  const { data, error } = await client.rpc("admin_create_inventory_product", {
    p_product: {
      id,
      name: name.trim(),
      description: description.trim(),
      category,
      supplierId,
      costPrice,
    },
    p_variants: variantRows,
    p_images: imageRows,
  });
  if (error) {
    console.error("No se pudo guardar el producto del inventario.", error);
    const message = error.message.includes("DUPLICATE_NAME")
      ? "Ya hay un producto con ese nombre. Ponle otro."
      : error.message.includes("SUPPLIER_REQUIRED")
      ? "Elige un suplidor activo para el producto."
      : error.message.includes("PRICE_BELOW_COST")
      ? "El costo es muy alto para un precio ya puesto en la Lista de precios. Corrige uno de los dos."
      : error.message.includes("PRICE_TOO_HIGH")
      ? "El precio que ya tiene en la Lista de precios es demasiado alto para ese costo. Revisa los dos: uno puede estar mal escrito."
      : error.code === "23514"
      ? "Revisa la categoría y los datos. Si son correctos, falta ejecutar en Supabase el archivo de categorías."
      : error.code === "42883"
      ? "Falta aplicar la migración del inventario en Supabase."
      : error.code === "42501"
        ? "Solo una administradora puede registrar productos."
        : error.code === "22023"
          ? "Revisa el costo, las fotos y las opciones del producto."
        : "No se pudo guardar el producto. Revisa la configuración de Supabase.";
    return jsonError(message, error.code === "42501" ? 403 : 500);
  }

  const { error: genderError } = await client.rpc("admin_set_product_gender", { p_product: id, p_gender: gender });
  if (genderError) console.error("El producto se guardó, pero no su género.", genderError);

  if (season) {
    const { error: seasonError } = await client.rpc("admin_set_product_season", { p_product: id, p_season: season });
    if (seasonError) console.error("El producto se guardó, pero no su temporada.", seasonError);
  }

  // Va antes de publicarlo. Si no se pudo bloquear, tampoco se publica.
  if (appBlocked === true) {
    const { error: blockedError } = await client.rpc("admin_set_product_app_blocked", { p_product: id, p_blocked: true });
    if (blockedError) {
      console.error("El producto se guardó, pero no se pudo bloquear en la aplicación.", blockedError);
      return NextResponse.json({ id: data, hidden: showOnWeb, notBlocked: true }, { status: 201 });
    }
  }

  // El producto nace oculto; solo se muestra si se pidió.
  if (showOnWeb) {
    const { error: listingError } = await client.rpc("admin_set_product_listed", { p_product: id, p_listed: true });
    if (listingError) {
      console.error("El producto se guardó, pero no se pudo mostrar en la web.", listingError);
      return NextResponse.json({ id: data, hidden: true }, { status: 201 });
    }
  }
  return NextResponse.json({ id: data }, { status: 201 });
}
