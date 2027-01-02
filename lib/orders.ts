import { discountName } from "@/lib/store-rules";
import type { Attempt } from "@/lib/deliveries";
import type { AppliedPromotion } from "@/lib/offers";
import type { VoucherReading } from "@/lib/payments";

export const orderStatuses = {
  reserved: "Apartado",
  payment_review: "Pago en revisión",
  payment_rejected: "Pago rechazado",
  confirmed: "Confirmado",
  collecting: "Recolectando",
  preparing: "Preparando",
  packed: "Empacado",
  shipped: "Envío",
  received: "Entregado",
  delivered: "Facturado",
  voided: "Anulado",
  cancelled: "Cancelado",
  expired: "Vencido",
} as const;
export type OrderStatus = keyof typeof orderStatuses;
/** Un color por estado, con contraste para letras blancas. */
export const statusColors: Record<OrderStatus, string> = {
  reserved: "#a16207",
  payment_review: "#2563eb",
  payment_rejected: "#dc2626",
  confirmed: "#15803d",
  collecting: "#c2410c",
  preparing: "#7c3aed",
  packed: "#0e7490",
  shipped: "#be185d",
  received: "#4d7c0f",
  delivered: "#334155",
  voided: "#6b625c",
  cancelled: "#7f1d1d",
  expired: "#86548a",
};
/** El mismo color, encendido: para fondos oscuros y degradados. */
export const statusGlows: Record<OrderStatus, string> = {
  reserved: "#ffb020",
  payment_review: "#4da3ff",
  payment_rejected: "#ff4d5e",
  confirmed: "#22d67d",
  collecting: "#ff8a3d",
  preparing: "#a974ff",
  packed: "#22d3ee",
  shipped: "#ff5fa8",
  received: "#a6e22e",
  delivered: "#dbe4f0",
  voided: "#a8a29e",
  cancelled: "#d1445c",
  expired: "#d69be0",
};

// La base de datos aplica los mismos plazos en "order_counts" y "get_cart".
export const reservedDays = 9;
export const reminderDays = 7;
const day = 86_400_000;

export const daysSince = (date: string) => Math.floor((Date.now() - new Date(date).getTime()) / day);
export const reservedUntil = (date: string) => new Date(new Date(date).getTime() + reservedDays * day);

export type OrderItem = {
  variant_id: string;
  product_name: string;
  option_name: string;
  quantity: number;
  unit_price: number;
  scanned: number;
  /** Lo que se pidió al otro almacén y todavía no ha pasado por el lector. */
  requested?: number;
  inventory_variants: { barcode: string } | null;
};

export type OrderPayment = { id: string; amount: number; voucher_path: string; status: "submitted" | "approved" | "rejected"; created_at: string; reference: string | null; image_hash: string | null; reading: VoucherReading | null };

export type Order = {
  id: string;
  customer_id: string;
  number: number;
  status: OrderStatus;
  source: "web" | "store";
  /** Lo hizo el cliente en la página web, aunque después lo siguiera el personal. */
  from_web: boolean;
  seller_id: string | null;
  seller_name: string | null;
  units: number;
  wholesale: boolean;
  total: number;
  shipping_cost: number;
  discount: number;
  /** Lo que rebajan los combos, y cuáles son. */
  promo_discount: number;
  promotions: AppliedPromotion[];
  coupon_code: string | null;
  coupon_discount: number;
  /** Puntos del cliente usados en este pedido: cada uno vale RD$1. */
  points_used: number;
  /** Unidades de regalo dentro de "units". */
  gift_units: number;
  /** Abonos ya pagados. */
  paid: number;
  note: string | null;
  assigned_to: string | null;
  assigned_name: string | null;
  packages: number | null;
  /** Hojas de «Frágil» que pidió quien lo empacó. */
  fragile_sheets: number;
  /** Una hoja de embalaje por paquete, con su código. */
  order_packages: { position: number; barcode: string }[];
  /** Cuándo firmó el delivery que lo recibió. */
  dispatched_at: string | null;
  /** Fecha aproximada, según el calendario de su ruta. */
  delivery_date: string | null;
  /** Para el enlace de la pre-factura. */
  public_token: string;
  order_notices: { kind: "confirmed" | "changed" | "invoiced"; created_at: string; whatsapp_at: string | null; email_at: string | null; done_at: string | null }[];
  shipping_info: string | null;
  created_at: string;
  saved_at: string | null;
  confirmed_at: string | null;
  delivery_method: "delivery" | "agency";
  payment_method: "cash" | "transfer" | "mixed";
  transfer_amount: number;
  payment_reason: string | null;
  payment_due_at: string | null;
  // Solo la administración recibe los pagos.
  customer_order_payments: OrderPayment[];
  /** Al entregarse o facturarse. */
  invoice_number: number | null;
  /** Lo que recibió el delivery en efectivo, y cuándo. */
  cash_collected: number | null;
  collected_at: string | null;
  /** Pruebas de la entrega de un pedido que ya tenía algo pagado. */
  delivery_photo: string | null;
  delivery_signature: string | null;
  // Solo la administración los recibe. Sin "reviewed_at" falta decidir qué hacer.
  delivery_attempts: (Attempt & { id: string; driver_name: string | null; reviewed_at: string | null })[];
  delivery_province: string | null;
  delivery_municipality: string | null;
  delivery_sector: string | null;
  delivery_address: string | null;
  delivery_routes: { name: string } | null;
  customers: {
    code: string;
    first_name: string;
    last_name: string | null;
    phone: string | null;
    province: string | null;
    municipality: string | null;
    sector: string | null;
    address: string | null;
    price_type: string | null;
    delivery_routes: { name: string } | null;
  };
  customer_order_items: OrderItem[];
};

export const orderColumns = "id, customer_id, number, status, source, from_web, seller_id, seller_name, units, wholesale, total, shipping_cost, discount, promo_discount, promotions, coupon_code, coupon_discount, points_used, gift_units, public_token, delivery_date, dispatched_at, order_packages(position, barcode), order_notices(kind, created_at, whatsapp_at, email_at, done_at), paid, note, assigned_to, assigned_name, packages, fragile_sheets, shipping_info, created_at, saved_at, confirmed_at, delivery_method, payment_method, transfer_amount, payment_reason, payment_due_at, invoice_number, cash_collected, collected_at, delivery_photo, delivery_signature, delivery_attempts(id, reason, detail, photo_path, driver_name, created_at, reviewed_at, returned_at, returned_by_name), customer_order_payments(id, amount, voucher_path, status, created_at, reference, image_hash, reading), delivery_province, delivery_municipality, delivery_sector, delivery_address, delivery_routes(name), customers(code, first_name, last_name, phone, province, municipality, sector, address, price_type, delivery_routes!customers_route_id_fkey(name)), customer_order_items(variant_id, product_name, option_name, quantity, unit_price, scanned, requested, inventory_variants(barcode))";

/** El «RD$» va escrito: algunos teléfonos no lo conocen y ponían «DOP». */
export const pesos = (amount: number, decimals: number) => `${amount < 0 ? "-" : ""}RD$${Math.abs(amount).toLocaleString("en-US", { minimumFractionDigits: decimals, maximumFractionDigits: decimals })}`;
export const money = (amount: number) => pesos(amount, 2);
/** Cómo se llega al total, si hay envío, combos o descuento. */
export function chargesOf(order: Order): [string, string][] {
  const shipping = Number(order.shipping_cost);
  const discount = Number(order.discount);
  const promo = Number(order.promo_discount);
  const coupon = Number(order.coupon_discount);
  const points = Number(order.points_used);
  if (!shipping && !discount && !promo && !coupon && !points) return [];
  return [
    ["Subtotal", money(Number(order.total) - shipping + discount + promo + coupon + points)],
    ...order.promotions.filter((promotion) => promotion.amount > 0).map((promotion): [string, string] => [promotion.name, `−${money(promotion.amount)}`]),
    ...(discount ? [[discountName(discount, order.customer_order_items.map((item) => item.quantity * Number(item.unit_price)), promo).label, `−${money(discount)}`] as [string, string]] : []),
    ...(coupon ? [[`Cupón ${order.coupon_code}`, `−${money(coupon)}`] as [string, string]] : []),
    ...(points ? [["Winky puntos", `−${money(points)}`] as [string, string]] : []),
    ["Envío", shipping || order.status === "reserved" ? money(shipping) : "GRATIS"],
  ];
}
export const chargesText = (order: Order) => chargesOf(order).map((line) => line.join(" ")).join(" · ");
export const invoiceName = (number: number) => `F-${String(number).padStart(6, "0")}`;
export const dueOf = (order: { total: number; paid: number }) => Math.max(0, Math.round((Number(order.total) - Number(order.paid)) * 100) / 100);
export const depositText = (order: { total: number; paid: number }) => Number(order.paid) > 0 ? `Abonó ${money(Number(order.paid))} · Debe ${money(dueOf(order))}` : "";
export const plainDate = (date: string) => new Intl.DateTimeFormat("es-DO", { dateStyle: "short", timeZone: "America/Santo_Domingo" }).format(new Date(date));
/** «26/12/26, 1:57 am»: sin los puntos de «a. m.», que chocan con el punto final de la frase. */
export const clockTime = (date: string) => new Intl.DateTimeFormat("es-DO", { timeStyle: "short", timeZone: "America/Santo_Domingo" }).format(new Date(date)).replace(/([ap])\.\s?m\.$/, "$1m");
export const shortDate = (date: string) => new Intl.DateTimeFormat("es-DO", { dateStyle: "short", timeStyle: "short", timeZone: "America/Santo_Domingo" }).format(new Date(date)).replace(/([ap])\.\s?m\.$/, "$1m");
export const itemName = (item: { product_name: string; option_name: string }) => [item.product_name, item.option_name].filter(Boolean).join(" · ");
export const customerName = ({ customers }: Order) => [customers.first_name, customers.last_name].filter(Boolean).join(" ");
export const sellerOf = (order: Order) => order.source === "web" ? "Página web" : order.seller_name || "Sin nombre";

// Con dirección temporal, este pedido usa su propia dirección y ruta.
export const isTemporary = (order: Order) => order.delivery_address !== null;
export const agencyGroup = "ENVÍO POR AGENCIA";
export const routeOf = (order: Order) => order.delivery_method === "agency"
  ? agencyGroup
  : (isTemporary(order) ? order.delivery_routes : order.customers.delivery_routes)?.name ?? "SIN RUTA";

/** Lo que falta cobrar y cómo; por agencia ya se pagó antes de confirmarlo. */
export function paymentText(order: Order) {
  const transfer = Number(order.transfer_amount);
  if (order.collected_at) {
    const before = Number(order.paid) - transfer;
    return `Cobrado el ${shortDate(order.collected_at)}: ${money(Number(order.cash_collected))} en efectivo y ${money(transfer)} por transferencia${before > 0 ? `, más ${money(before)} abonados antes` : ""}`;
  }
  const total = dueOf(order);
  if (total === 0) return "Pagado completo con abonos: no hay nada que cobrar";
  if (order.delivery_method === "agency") {
    return ["payment_review", "payment_rejected"].includes(order.status) ? `Transferencia sin confirmar: ${money(transfer)}` : `Pagado por transferencia: ${money(transfer)}`;
  }
  if (order.status === "received" || order.status === "delivered") {
    return order.payment_method === "mixed" ? `Cobrado: ${money(total - transfer)} en efectivo y ${money(transfer)} por transferencia` : `Cobrado ${order.payment_method === "cash" ? "en efectivo" : "por transferencia"}: ${money(total)}`;
  }
  if (order.payment_method === "transfer") return `Cobrar por transferencia: ${money(total)}`;
  if (order.payment_method === "mixed") return `Cobrar en efectivo: ${money(total - transfer)} · por transferencia: ${money(transfer)}`;
  return `Cobrar en efectivo: ${money(total)}`;
}
export const addressOf = (order: Order) => (isTemporary(order)
  ? [order.delivery_address, order.delivery_sector, order.delivery_municipality, order.delivery_province]
  : [order.customers.address, order.customers.sector, order.customers.municipality, order.customers.province]).filter(Boolean).join(", ");
