import { canPost, type FoundGroup } from "@/lib/group-post";

/** Los grupos de WhatsApp a los que se les pide la mercancía que no está en el almacén de Santiago. "name": cómo se reconoce en WhatsApp, sin tildes ni mayúsculas. */
export const supplyGroups: { key: string; name: string; match: RegExp }[] = [
  { key: "altagracia", name: "Winkel Pedidos La Altagracia", match: /^winkel pedidos? la altagracia/ },
  { key: "puerto-plata", name: "Winkel Pedidos Puerto Plata", match: /^winkel pedidos? puerto plata/ },
  { key: "la-vega", name: "Winkel Pedidos La Vega", match: /^winkel pedidos? la vega/ },
  { key: "sur", name: "Winkel Pedidos Sur", match: /^winkel pedidos? sur/ },
  { key: "santiago", name: "Winkel Pedidos Santiago", match: /^winkel pedidos? santiago/ },
  { key: "la-linea", name: "Winkel Pedidos La Línea", match: /^winkel pedidos? la linea/ },
  { key: "conjuntos", name: "Winkel Producción de Conjuntos", match: /^winkel produccion (de )?conjuntos?/ },
  { key: "cristiana", name: "Winkel Producción Cristiana", match: /^winkel produccion cristiana/ },
  { key: "easy-home", name: "Pedidos Easy Home", match: /easy ?home/ },
  { key: "bolsos", name: "Winkel Bolsos y Mochilas", match: /^winkel bolsos/ },
];
export const supplySearches = ["winkel pedido", "winkel produccion", "winkel producción", "easy home", "bolsos"];
export const supplyGroupName = (key: string) => supplyGroups.find((group) => group.key === key)?.name ?? key;

/** Una línea de "supply_plan": lo que falta por pasar y a qué grupo va. */
export type SupplyLine = { variant_id: string; name: string; color: string; design: string; size: string; missing: number; group_key: string; reason: "supplier" | "route" | "store"; route: string; photo: string | null };
export type SupplyRequest = { id: number; order: number; name: string; quantity: number; group: string; status: "waiting" | "sent" | "failed"; problem: string | null; at: string; by: string | null; photo: string | null };

/** Por qué no se le puede escribir a un grupo, o "" si está listo. */
export const supplyProblem = (group: FoundGroup) => canPost(group) ? "" : group.name === null
  ? "No aparece en WhaTicket. El número de la tienda tiene que estar en el grupo y otra persona tiene que escribir un punto (.) ahí."
  : "Nadie ha escrito ahí en 7 días. Pide que otra persona escriba un punto (.) en ese grupo.";
export const supplyProblems: Record<string, string> = {
  closed: "Nadie ha escrito en ese grupo en 7 días. Pide que otra persona escriba un punto (.) ahí y pulsa «Mandar otra vez».",
  unknown: "WhaTicket no contestó. Mira el grupo: si el mensaje está, pulsa «Ya salió».",
  rejected: "WhaTicket no aceptó el mensaje. Revisa que WhatsApp esté conectado y pulsa «Mandar otra vez».",
};
export const supplyMissing = "Falta un paso: ejecuta en Supabase el archivo 20261231000000_missing_goods.sql.";
