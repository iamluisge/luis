import type { BlockedProduct } from "@/lib/app-blocked-list";

export const blockedName = "Artículo no disponible en la aplicación";

const nameKeys = new Set(["name", "product", "product_name", "productName", "article"]);
const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === "object" && value !== null && !Array.isArray(value);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/**
 * Quita de una respuesta los productos que no pueden salir en la aplicación, con sus fotos.
 * Los renglones de un pedido no se quitan, porque faltarían en la cuenta y al empacar: salen sin su nombre ni su foto.
 */
export function withoutBlocked(text: string, blocked: BlockedProduct[]): string {
  if (blocked.length === 0) return text;
  const lower = text.toLowerCase();
  // El nombre puede venir con comillas o barras escapadas dentro del JSON.
  const present = blocked.filter(({ id, name }) => lower.includes(id) || lower.includes(JSON.stringify(name).slice(1, -1).toLowerCase()));
  if (present.length === 0) return text;
  const ids = new Set(present.map(({ id }) => id));
  const names = new Set(present.map(({ name }) => name.trim().toLowerCase()));
  // Dentro de un texto más largo solo se busca un nombre largo: uno corto taparía otras palabras.
  const long = present.map(({ name }) => name.trim()).filter((name) => name.length >= 8).sort((first, second) => second.length - first.length);
  const inside = long.length > 0 ? new RegExp(long.map(escaped).join("|"), "gi") : null;

  const hasId = (value: string) => value.length > 36 && [...ids].some((id) => value.includes(id));
  const isBlocked = (value: unknown) => typeof value === "string" && ids.has(value);
  const goes = (item: unknown): boolean => {
    if (typeof item === "string") return ids.has(item) || hasId(item);
    if (!isRecord(item) || "quantity" in item) return false;
    const product = item.inventory_products;
    return isBlocked(item.id) || isBlocked(item.product_id) || (isRecord(product) && isBlocked(product.id)) || Object.values(item).some((value) => typeof value === "string" && hasId(value));
  };
  const clean = (value: unknown, key = ""): unknown => {
    if (typeof value === "string") {
      if (ids.has(value)) return value;
      if (hasId(value)) return null;
      // Un nombre corto podría ser también el de una persona: solo cuenta donde va el del producto.
      if (nameKeys.has(key) && names.has(value.trim().toLowerCase())) return blockedName;
      return inside ? value.replace(inside, blockedName) : value;
    }
    if (Array.isArray(value)) return value.filter((item) => !goes(item)).map((item) => clean(item, key));
    if (!isRecord(value)) return value;
    const own = isBlocked(value.id);
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, own && key === "description" ? "" : clean(item, key)]));
  };
  return JSON.stringify(clean(JSON.parse(text)));
}
