import { longDay } from "@/lib/calendar";
import { publicSite } from "@/lib/deliveries";
import { offerNames, type AppliedPromotion } from "@/lib/offers";
import { formatPhone } from "@/lib/dominican-republic";
import { invoiceName, itemName, money, shortDate, type OrderStatus } from "@/lib/orders";
import { mergePrices, type PriceChange } from "@/lib/winky-news";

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
  /** Falta hasta instalar 20261227110000_price_and_removal_notices.sql. */
  price_changes?: (PriceChange & { notice_id: string })[];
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

export const priceText = (change: PriceChange) =>
  `${change.product_name}: antes ${money(Number(change.old_price))}, ahora ${money(Number(change.new_price))}${change.offer_kind ? ` (${offerNames[change.offer_kind].toLowerCase()})` : ""}`;

type Counted = Pick<Receipt, "number" | "units" | "total" | "paid" | "delivery_date">;

/** Qué le pasó al pedido, en una frase. */
export function changeTitle(number: number, changes: OrderChange[], prices: PriceChange[]) {
  const count = (many: number, plural: string) => many === 1 ? "un artículo" : `${many} ${plural}`;
  if (changes.length > 0 && prices.length === 0 && changes.every((change) => change.quantity < 0)) return `Retiramos ${count(changes.length, "artículos")} de tu pedido N.º ${number}`;
  if (prices.length > 0 && changes.length === 0) return `Cambió el precio de ${count(prices.length, "artículos")} de tu pedido N.º ${number}`;
  return `Tu pedido N.º ${number} tuvo cambios`;
}
/** Cómo queda la cuenta después del cambio. */
function newAccount({ units, total, paid }: Counted) {
  const due = Math.round((Number(total) - Number(paid)) * 100) / 100;
  return [
    `Artículos: ${units}`, `Total: ${money(Number(total))}`,
    ...(Number(paid) > 0 ? [`Pagado: ${money(Number(paid))}`, due >= 0 ? `Te falta por pagar: ${money(due)}` : `Te queda a favor: ${money(-due)} (te contactaremos)`] : []),
  ];
}

/** La frase central del aviso: también va en la plantilla oficial de WhatsApp. */
export function noticeSummary(kind: "confirmed" | "changed", receipt: Counted, changes: OrderChange[], prices: PriceChange[] = []) {
  if (kind === "confirmed") return `Confirmamos tu pedido N.º ${receipt.number} por ${money(Number(receipt.total))}.${receipt.delivery_date ? ` Fecha aproximada de entrega: ${longDay(receipt.delivery_date)}.` : ""}`;
  const told = [...changes.map(changeText), ...prices.map(priceText)];
  const more = told.length > 3 ? ` y ${told.length - 3} cambios más` : "";
  return `${changeTitle(receipt.number, changes, prices)}.${told.length ? ` ${told.slice(0, 3).join(". ")}${more}.` : ""} ${newAccount(receipt).slice(1).join(". ")}.`;
}
/** WhatsApp corta los textos muy largos al pie de una foto: lo demás se ve en la factura. */
const listedChanges = 12;
function changedText(name: string, receipt: Counted, changes: OrderChange[], prices: PriceChange[], token: string) {
  // Si todo lo de la lista se retiró, ya lo dice la primera frase.
  const removed = changeTitle(receipt.number, changes, prices).startsWith("Retiramos");
  const told = [...changes.map((change) => removed ? changeText(change).replace("Retiramos ", "") : changeText(change)), ...prices.map(priceText)];
  const list = told.slice(0, listedChanges).map((line) => `• ${line}`);
  if (told.length > listedChanges) list.push(`• Y ${told.length - listedChanges} más, que verás en tu factura`);
  return [
    `Hola, ${name}. ${changeTitle(receipt.number, changes, prices)}${list.length ? ":" : "."}`,
    ...(list.length ? [list.join("\n")] : []),
    `Así queda tu factura:\n${newAccount(receipt).join("\n")}`,
    `Revisa aquí tu factura actualizada: ${receiptLink(token)}`,
    "Si tienes alguna duda, responde a este mensaje. Gracias por comprar en Winkel.",
  ].join("\n\n");
}
export const noticeText = (kind: "confirmed" | "changed", name: string, receipt: Counted & Pick<Receipt, "located">, changes: OrderChange[], token: string, prices: PriceChange[] = []) => kind === "changed"
  ? changedText(name, receipt, changes, prices, token)
  : `Hola, ${name}. ${noticeSummary(kind, receipt, changes)} Aquí está tu pre-factura: ${receiptLink(token)}${receipt.located === false ? `\n\nSi todavía no lo has hecho, envíanos la ubicación donde lo vas a recibir: ${publicSite()}/ubicacion/${token}` : ""}\n\nGracias por comprar en Winkel.`;

/** A quien tiene un apartado se le dice qué precio cambió, sin mandarle factura. */
export const priceSummary = (number: number, total: number, prices: PriceChange[]) =>
  `${prices.length === 1 ? "Cambió el precio de un artículo" : `Cambió el precio de ${prices.length} artículos`} que tienes en tu apartado N.º ${number}: ${prices.map(priceText).join("; ")}. El total ahora es ${money(Number(total))}.`;
export function priceMessage(name: string, number: number, total: number, prices: PriceChange[]) {
  const list = prices.slice(0, listedChanges).map((change) => `• ${priceText(change)}`);
  if (prices.length > listedChanges) list.push(`• Y ${prices.length - listedChanges} más`);
  return `Hola, ${name}. ${prices.length === 1 ? "Cambió el precio de un artículo" : `Cambió el precio de ${prices.length} artículos`} que tienes en tu apartado N.º ${number} de Winkel:\n\n${list.join("\n")}\n\nEl total de tu apartado ahora es ${money(Number(total))}. Si tienes alguna duda, responde a este mensaje.`;
}
export { mergePrices };

/** La cuenta de un apartado, cuando el cliente la pide. */
export function accountSummary(receipt: Pick<Receipt, "number" | "units" | "total" | "paid" | "credit">) {
  const due = receiptDue(receipt);
  return `Esta es la cuenta de tu apartado N.º ${receipt.number}: ${receipt.units} ${receipt.units === 1 ? "artículo" : "artículos"} por ${money(Number(receipt.total))}.${due !== Number(receipt.total) ? ` Te falta por pagar ${money(due)}.` : ""}`;
}
export const accountText = (name: string, receipt: Parameters<typeof accountSummary>[0], token: string) =>
  `Hola, ${name}. ${accountSummary(receipt)}\n\nPor favor, revisa que todo esté en orden. Si todo está bien, confirma tu pedido en este enlace para darle salida: ${receiptLink(token)}\n\nAl confirmar, ahí mismo podrás enviarnos la ubicación donde lo vas a recibir.\n\nGracias por comprar en Winkel.`;

/** La factura o pre-factura que manda el delivery desde su lista. */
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
  if (Number(receipt.points_used ?? 0) > 0) totals.push({ label: "WINKY PUNTOS USADOS", amount: `-${plainAmount(Number(receipt.points_used))}` });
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
