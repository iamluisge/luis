import { longDay } from "@/lib/calendar";
import { publicSite } from "@/lib/deliveries";
import type { AppliedPromotion } from "@/lib/offers";
import { itemName, money, type OrderStatus } from "@/lib/orders";

export const changeReasons = {
  unavailable: "No está disponible",
  damaged: "Está dañado",
  mistake: "Fue un error en el pedido",
  customer: "Lo pidió el cliente",
} as const;
export type ChangeReason = keyof typeof changeReasons;
export type OrderChange = { product_name: string; option_name: string; quantity: number; reason: ChangeReason | null };

/** Lo que devuelve "order_receipt". */
export type Receipt = {
  number: number;
  invoice_number: number | null;
  status: OrderStatus;
  name: string;
  customer: string;
  code: string;
  date: string;
  units: number;
  /** Fecha aproximada de entrega. */
  delivery_date: string | null;
  discount: number;
  promotions: AppliedPromotion[];
  shipping_cost: number;
  total: number;
  paid: number;
  /** Solo en un apartado: el saldo a favor que se descuenta al confirmar. */
  credit?: number;
  items: { product_name: string; option_name: string; quantity: number; unit_price: number }[];
  changes: (OrderChange & { notice_id: string | null })[];
};

const customerReasons: Record<ChangeReason, string> = { unavailable: "no estaba disponible", damaged: "tenía un defecto", mistake: "había un error en el pedido", customer: "a petición tuya" };
export const changeText = (change: OrderChange) => change.quantity > 0
  ? `Agregamos ${change.quantity} × ${itemName(change)}`
  : `Retiramos ${-change.quantity} × ${itemName(change)}${change.reason ? ` (${customerReasons[change.reason]})` : ""}`;

/** Suma lo que se cambió varias veces antes de avisar; lo que quedó igual no se menciona. */
export function mergeChanges<Change extends OrderChange>(changes: Change[]): Change[] {
  const merged = new Map<string, Change>();
  for (const change of changes) {
    const key = itemName(change);
    const before = merged.get(key);
    merged.set(key, before ? { ...change, quantity: before.quantity + change.quantity, reason: change.reason ?? before.reason } : change);
  }
  return [...merged.values()].filter((change) => change.quantity !== 0);
}

export const receiptDue = (receipt: Pick<Receipt, "total" | "paid" | "credit">) =>
  Math.max(0, Math.round((Number(receipt.total) - Number(receipt.paid) - Number(receipt.credit ?? 0)) * 100) / 100);

export const receiptLink = (token: string) => `${publicSite()}/prefactura/${token}`;

/** La frase central del aviso: también va en la plantilla oficial de WhatsApp. */
export function noticeSummary(kind: "confirmed" | "changed", receipt: Pick<Receipt, "number" | "total" | "delivery_date">, changes: OrderChange[]) {
  if (kind === "confirmed") return `Confirmamos tu pedido N.º ${receipt.number} por ${money(Number(receipt.total))}.${receipt.delivery_date ? ` Fecha aproximada de entrega: ${longDay(receipt.delivery_date)}.` : ""}`;
  const listed = changes.slice(0, 3).map(changeText);
  const more = changes.length > 3 ? ` y ${changes.length - 3} cambios más` : "";
  return `Tu pedido N.º ${receipt.number} tuvo cambios.${listed.length ? ` ${listed.join(". ")}${more}.` : ""} El nuevo total es ${money(Number(receipt.total))}.`;
}
export const noticeText = (kind: "confirmed" | "changed", name: string, receipt: Pick<Receipt, "number" | "total" | "delivery_date">, changes: OrderChange[], token: string) =>
  `Hola, ${name}. ${noticeSummary(kind, receipt, changes)} ${kind === "confirmed" ? "Aquí está tu prefactura" : "Aquí está tu prefactura actualizada"}: ${receiptLink(token)}\n\nGracias por comprar en Winkel.`;

/** La cuenta de un apartado, cuando el cliente la pide. */
export function accountSummary(receipt: Pick<Receipt, "number" | "units" | "total" | "paid" | "credit">) {
  const due = receiptDue(receipt);
  return `Esta es la cuenta de tu apartado N.º ${receipt.number}: ${receipt.units} ${receipt.units === 1 ? "artículo" : "artículos"} por ${money(Number(receipt.total))}.${due !== Number(receipt.total) ? ` Te falta por pagar ${money(due)}.` : ""}`;
}
export const accountText = (name: string, receipt: Parameters<typeof accountSummary>[0], token: string) =>
  `Hola, ${name}. ${accountSummary(receipt)} Aquí puedes ver el detalle: ${receiptLink(token)}\n\nGracias por comprar en Winkel.`;
