import { longDay } from "@/lib/calendar";
import { pointsLines, type OrderPoints } from "@/lib/benefits";
import { publicSite } from "@/lib/deliveries";
import { offerNames, type AppliedPromotion } from "@/lib/offers";
import { formatPhone } from "@/lib/dominican-republic";
import { invoiceName, itemName, money, shortDate, type OrderStatus } from "@/lib/orders";
import { returnDays } from "@/lib/returns";
import { discountName } from "@/lib/store-rules";
import { mergePrices, type PriceChange } from "@/lib/winky-news";

export const changeReasons = {
  unavailable: "No está disponible",
  damaged: "Está dañado",
  mistake: "Fue un error en el pedido",
  customer: "Lo pidió el cliente",
} as const;
export type ChangeReason = keyof typeof changeReasons;
export type OrderChange = { product_name: string; option_name: string; quantity: number; reason: ChangeReason | null };

/** Los pedidos que ya no siguen: cómo se llama su cuenta y lo que se le dice al cliente cuando la abre. */
export const closedOrders: Partial<Record<OrderStatus, { title: string; notice: string }>> = {
  voided: { title: "Pedido anulado", notice: "Este pedido se anuló." },
  cancelled: { title: "Pedido cancelado", notice: "Este pedido se canceló por irresponsabilidad: no se cumplió con lo acordado." },
  expired: { title: "Apartado eliminado", notice: "Este apartado se eliminó antes de confirmarse." },
};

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
  /** Falta hasta instalar 20270102170000_points_for_customers.sql. */
  points?: OrderPoints | null;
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
/** Para la factura: lo que se quitó o cambió y todavía no se le había dicho. */
export const invoiceChanges = (changes: OrderChange[], prices: PriceChange[]) => changes.length + prices.length === 0 ? ""
  : `\n\nTu pedido tuvo cambios:\n${[...changes.map(changeText), ...prices.map(priceText)].slice(0, listedChanges).map((line) => `• ${line}`).join("\n")}`;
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

/** La factura: sale sola al facturarse el pedido, y el delivery puede mandarla desde su lista. */
export function invoiceSummary(receipt: Pick<Receipt, "number" | "invoice_number" | "total" | "paid" | "credit">) {
  const due = receiptDue(receipt);
  return receipt.invoice_number !== null
    ? `Aquí tienes tu factura ${invoiceName(receipt.invoice_number)}, de tu pedido N.º ${receipt.number}, por ${money(Number(receipt.total))}.`
    : `Esta es la factura de tu pedido N.º ${receipt.number}, por ${money(Number(receipt.total))}. ${due > 0 ? `Al recibirlo debes pagar ${money(due)}.` : "Ya está pagado."}`;
}
export const invoiceText = (name: string, receipt: Parameters<typeof invoiceSummary>[0], token: string) =>
  `Hola, ${name}. ${invoiceSummary(receipt)} Puedes verla aquí: ${receiptLink(token)}\n\nGracias por comprar en Winkel.`;

/** Pone sus Winky puntos en el mensaje, antes de la despedida. En un pedido que ya no sigue, no. */
export function withPoints(body: string, receipt: Pick<Receipt, "points" | "status" | "invoice_number">) {
  // WhatsApp corta el pie de una foto muy largo: ahí ya van en la imagen.
  if (!receipt.points || closedOrders[receipt.status] || body.length > 750) return body;
  const parts = body.split("\n\n");
  const end = parts.findLastIndex((part) => part.includes("Gracias por comprar en Winkel"));
  parts.splice(end < 0 ? parts.length : end, 0, `🐾 *TUS WINKY PUNTOS*\n${pointsLines(receipt.points, receipt.invoice_number !== null).join("\n")}`);
  return parts.join("\n\n");
}

const plainAmount = (amount: number) => amount.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const shortDay = (date: string) => date.split("-").reverse().join("/");

/** El plazo de los cambios, al pie de la factura y de la pre-factura. */
export const returnNote = (closed: boolean) => `Cambios: tienes ${returnDays} días ${closed ? "desde que recibiste esta factura" : "desde que recibas tu factura"} para pedirlos. El artículo debe estar intacto y sin usar. Pasada esa fecha, no se puede cambiar.`;

export type TicketTotal = { label: string; /** De qué es. */ reason?: string; amount: string; kind?: "off" | "free" | "due" };

/** Lo que lleva la factura: lo usan la página del enlace y la foto. */
export function receiptTicket(receipt: Receipt) {
  const ended = closedOrders[receipt.status];
  const closed = receipt.invoice_number !== null;
  const reserved = receipt.status === "reserved";
  const total = Number(receipt.total);
  const shipping = Number(receipt.shipping_cost);
  const due = receiptDue(receipt);
  const amounts = receipt.items.map((item) => Math.round(item.quantity * Number(item.unit_price) * 100) / 100);
  const subtotal = Math.round(amounts.reduce((sum, amount) => sum + amount, 0) * 100) / 100;
  const phone = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/^1(?=\d{10}$)/, "");
  const details = [
    { label: "Cliente", value: receipt.customer },
    { label: "Código", value: receipt.code },
    { label: "Fecha", value: shortDate(receipt.date) },
    ...(!closed && !ended && !reserved && receipt.delivery_date ? [{ label: "Entrega aproximada", value: shortDay(receipt.delivery_date) }] : []),
    ...(receipt.seller ? [{ label: "Vendedora", value: receipt.seller }] : []),
    ...(receipt.route && receipt.route !== "SIN RUTA" ? [{ label: "Zona", value: receipt.route }] : []),
  ];
  const off = (label: string, amount: number, reason?: string): TicketTotal[] => amount > 0 ? [{ label, reason, amount: `-${plainAmount(amount)}`, kind: "off" }] : [];
  const discount = Number(receipt.discount);
  const named = discountName(discount, amounts, receipt.promotions.reduce((sum, { amount }) => sum + amount, 0));
  const totals: TicketTotal[] = [
    { label: "Subtotal", amount: plainAmount(subtotal) },
    ...receipt.promotions.flatMap(({ name, amount }) => off(name, amount)),
    ...off(named.label, discount, named.reason),
    ...off(`Cupón ${receipt.coupon_code}`, Number(receipt.coupon_discount ?? 0)),
    ...off("Winky puntos usados", Number(receipt.points_used ?? 0)),
    { label: "ITBIS", amount: plainAmount(0) },
    // En un apartado, cero también puede ser que falte la tarifa de su zona: no se promete gratis.
    ...(!reserved || shipping > 0 ? [shipping > 0 ? { label: "Envío", amount: plainAmount(shipping) } : { label: "Envío", amount: "GRATIS", kind: "free" as const }] : []),
    ...(closed || ended || due === total ? [] : [
      { label: "Total", amount: plainAmount(total) },
      ...off("Abonado", Number(receipt.paid)),
      ...off("Saldo a favor", Number(receipt.credit ?? 0)),
    ]),
    { label: closed || ended ? "Total" : "Total a pagar", amount: money(closed || ended ? total : due), kind: "due" },
  ];
  return {
    title: closed ? "Factura" : ended?.title ?? "Pre-factura",
    number: closed ? invoiceName(receipt.invoice_number!) : `${reserved ? "Apartado" : "Pedido"} N.º ${receipt.number}`,
    /** Ya facturado, también se dice de qué pedido es. */
    order: closed ? `Pedido N.º ${receipt.number}` : "",
    place: "Santiago, República Dominicana",
    phone: phone && `WhatsApp: ${formatPhone(phone)}`,
    details,
    units: `${receipt.units} ${receipt.units === 1 ? "artículo" : "artículos"}`,
    lines: receipt.items.map((item, index) => {
      const options = [["Color", item.color], ["Diseño", item.design], ["Talla", item.size]].flatMap(([label, value]) => value ? [value.toLocaleLowerCase("es").startsWith(label!.toLocaleLowerCase("es")) ? value : `${label}: ${value}`] : []);
      return {
        name: item.product_name,
        photos: item.photos,
        options: options.length > 0 ? options.join(" · ") : item.option_name,
        quantity: item.quantity, price: plainAmount(Number(item.unit_price)), total: plainAmount(amounts[index]),
      };
    }),
    totals,
    notes: [
      ...(reserved ? ["Tu apartado sigue abierto: el total puede cambiar si agregas o quitas artículos."] : []),
      ...(closed || ended ? [] : ["Es un detalle de tu pedido, no un comprobante fiscal. Recibirás tu factura al entregártelo."]),
    ],
    returns: returnNote(closed),
    points: receipt.points && !ended ? pointsLines(receipt.points, closed) : [],
  };
}
