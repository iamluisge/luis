import { longDay } from "@/lib/calendar";
import { publicSite } from "@/lib/deliveries";
import type { AppliedPromotion } from "@/lib/offers";
import { formatPhone } from "@/lib/dominican-republic";
import { invoiceName, itemName, money, shortDate, type OrderStatus } from "@/lib/orders";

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
  /** Faltan hasta instalar 20261226350000_points_and_coupons.sql. */
  coupon_code?: string | null;
  coupon_discount?: number;
  points_used?: number;
  shipping_cost: number;
  total: number;
  paid: number;
  /** Solo en un apartado: el saldo a favor que se descuenta al confirmar. */
  credit?: number;
  /** Si ya mandó dónde recibe; nulo si va por agencia. Falta hasta instalar 20261226240000_receipt_details.sql, y con él la confirmación del cliente. */
  located?: boolean | null;
  /** Vendedora y ruta. Faltan hasta instalar ese mismo archivo, igual que las opciones por separado. */
  seller?: string | null;
  route?: string | null;
  items: { product_name: string; option_name: string; color?: string | null; design?: string | null; size?: string | null; photos?: string[]; quantity: number; unit_price: number }[];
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
export const noticeText = (kind: "confirmed" | "changed", name: string, receipt: Pick<Receipt, "number" | "total" | "delivery_date" | "located">, changes: OrderChange[], token: string) =>
  `Hola, ${name}. ${noticeSummary(kind, receipt, changes)} ${kind === "confirmed" ? "Aquí está tu prefactura" : "Aquí está tu prefactura actualizada"}: ${receiptLink(token)}${kind === "confirmed" && receipt.located === false ? `\n\nSi todavía no lo has hecho, envíanos la ubicación donde lo vas a recibir: ${publicSite()}/ubicacion/${token}` : ""}\n\nGracias por comprar en Winkel.`;

/** La cuenta de un apartado, cuando el cliente la pide. */
export function accountSummary(receipt: Pick<Receipt, "number" | "units" | "total" | "paid" | "credit">) {
  const due = receiptDue(receipt);
  return `Esta es la cuenta de tu apartado N.º ${receipt.number}: ${receipt.units} ${receipt.units === 1 ? "artículo" : "artículos"} por ${money(Number(receipt.total))}.${due !== Number(receipt.total) ? ` Te falta por pagar ${money(due)}.` : ""}`;
}
export const accountText = (name: string, receipt: Parameters<typeof accountSummary>[0], token: string) =>
  `Hola, ${name}. ${accountSummary(receipt)}\n\nPor favor, revisa que todo esté en orden. Si todo está bien, confirma tu pedido en este enlace para darle salida: ${receiptLink(token)}\n\nAl confirmar, ahí mismo podrás enviarnos la ubicación donde lo vas a recibir.\n\nGracias por comprar en Winkel.`;

/** La factura o prefactura que manda el delivery desde su lista. */
export function invoiceSummary(receipt: Pick<Receipt, "number" | "invoice_number" | "total" | "paid" | "credit">) {
  const due = receiptDue(receipt);
  return receipt.invoice_number !== null
    ? `Su pedido N.º ${receipt.number} ya fue entregado. Esta es su factura ${invoiceName(receipt.invoice_number)}, por ${money(Number(receipt.total))}.`
    : `Esta es la factura de su pedido N.º ${receipt.number}, por ${money(Number(receipt.total))}. ${due > 0 ? `Al recibirlo debe pagar ${money(due)}.` : "Ya está pagado."}`;
}
export const invoiceText = (name: string, receipt: Parameters<typeof invoiceSummary>[0], token: string) =>
  `Hola, ${name}. ${invoiceSummary(receipt)} Puede verla aquí: ${receiptLink(token)}\n\nGracias por comprar en Winkel.`;

const plainAmount = (amount: number) => amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shortDay = (date: string) => date.split("-").reverse().join("/");

/** Lo que lleva el papel, en el orden del sistema anterior: lo usan la página del enlace y la foto. */
export function receiptTicket(receipt: Receipt) {
  const closed = receipt.invoice_number !== null;
  const reserved = receipt.status === "reserved";
  const total = Number(receipt.total);
  const shipping = Number(receipt.shipping_cost);
  const due = receiptDue(receipt);
  const subtotal = receipt.items.reduce((sum, item) => sum + Math.round(item.quantity * Number(item.unit_price) * 100), 0) / 100;
  const phone = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/^1(?=\d{10}$)/, "");
  const details: [string, string][] = [
    [`${reserved ? "APARTADO" : "ORD."} #: ${receipt.number}`, shortDate(receipt.date)],
    [`CÓDIGO: ${receipt.code}`, !closed && !reserved && receipt.delivery_date ? `ENT.: ${shortDay(receipt.delivery_date)}` : ""],
    [`CTE: ${receipt.customer.toLocaleUpperCase("es")}`, ""],
  ];
  if (receipt.seller) details.push([`VEND: ${receipt.seller.toLocaleUpperCase("es")}`, ""]);
  if (receipt.route && receipt.route !== "SIN RUTA") details.push([`ZONA: ${receipt.route}`, ""]);
  const totals: { label: string; amount: string; strong?: boolean }[] = [{ label: "SUB-TOTAL", amount: plainAmount(subtotal) }];
  for (const promotion of receipt.promotions) if (promotion.amount > 0) totals.push({ label: promotion.name.toLocaleUpperCase("es"), amount: `-${plainAmount(promotion.amount)}` });
  if (Number(receipt.discount) > 0) totals.push({ label: "DESCUENTO", amount: `-${plainAmount(Number(receipt.discount))}` });
  if (Number(receipt.coupon_discount ?? 0) > 0) totals.push({ label: `CUPÓN ${receipt.coupon_code}`, amount: `-${plainAmount(Number(receipt.coupon_discount))}` });
  if (Number(receipt.points_used ?? 0) > 0) totals.push({ label: "PUNTOS USADOS", amount: `-${plainAmount(Number(receipt.points_used))}` });
  totals.push({ label: "ITBIS", amount: plainAmount(0) });
  // En un apartado, cero también puede ser que falte la tarifa de su zona: no se promete gratis.
  if (!reserved || shipping > 0) totals.push({ label: "FLETE", amount: shipping > 0 ? plainAmount(shipping) : "GRATIS" });
  if (closed || due === total) totals.push({ label: closed ? "TOTAL" : "TOTAL A PAGAR", amount: money(total), strong: true });
  else {
    totals.push({ label: "TOTAL", amount: plainAmount(total) });
    if (Number(receipt.paid) > 0) totals.push({ label: "ABONADO", amount: `-${plainAmount(Number(receipt.paid))}` });
    if (Number(receipt.credit ?? 0) > 0) totals.push({ label: "SALDO A FAVOR", amount: `-${plainAmount(Number(receipt.credit))}` });
    totals.push({ label: "TOTAL A PAGAR", amount: money(due), strong: true });
  }
  return {
    title: closed ? `FACTURA ${invoiceName(receipt.invoice_number!)}` : "PRE-FACTURA",
    place: "SANTIAGO, REP. DOM.",
    phone: phone && `CEL: ${formatPhone(phone)}`,
    details,
    lines: receipt.items.map((item) => {
      const options = [{ label: "COLOR", value: item.color }, { label: "DISEÑO", value: item.design }, { label: "TALLA", value: item.size }]
        .flatMap(({ label, value }) => value ? [{ label, value: value.toLocaleUpperCase("es") }] : []);
      return {
        name: item.product_name.toLocaleUpperCase("es"),
        photos: item.photos,
        options: options.length === 0 && item.option_name ? [{ label: "OPCIÓN", value: item.option_name.toLocaleUpperCase("es") }] : options,
        quantity: String(item.quantity), price: plainAmount(Number(item.unit_price)), total: plainAmount(item.quantity * Number(item.unit_price)),
      };
    }),
    totals,
    notes: [
      ...(reserved ? ["Tu apartado sigue abierto: el total puede cambiar si agregas o quitas artículos."] : []),
      ...(closed ? [] : ["Es un detalle de tu pedido, no un comprobante fiscal. Recibirás tu factura al entregártelo."]),
    ],
  };
}
