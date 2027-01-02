import { money } from "@/lib/orders";

/** Por qué un cupón ya puesto no descuenta: lo dice "coupon_problem". */
export type BenefitProblem = "COUPON_ENDED" | "COUPON_NOT_STARTED" | "COUPON_SOLD_OUT" | "COUPON_USED" | "COUPON_ONLY_OFFERS" | "COUPON_MINIMUM";

/** Se traducen en "lib/i18n.ts". */
export const benefitTexts: Record<BenefitProblem | "COUPON_UNKNOWN" | "POINTS_MINIMUM" | "BELOW_DEPOSIT" | "CART_EXPIRED" | "SAVE_FAILED", string> = {
  COUPON_UNKNOWN: "Ese cupón no existe. Revisa cómo está escrito.",
  COUPON_ENDED: "Este cupón ya terminó.",
  COUPON_NOT_STARTED: "Este cupón todavía no empieza.",
  COUPON_SOLD_OUT: "Este cupón ya se agotó.",
  COUPON_USED: "Ya usaste este cupón.",
  COUPON_ONLY_OFFERS: "Este cupón no descuenta los productos en oferta.",
  COUPON_MINIMUM: "Tu compra no llega al mínimo de este cupón.",
  POINTS_MINIMUM: "Todavía no tienes Winky puntos suficientes para usarlos.",
  BELOW_DEPOSIT: "Con ese descuento el total sería menos de lo que ya abonaste.",
  CART_EXPIRED: "Tu carrito cambió. Recarga la página.",
  SAVE_FAILED: "No se pudo aplicar. Inténtalo otra vez.",
};

export type PointsMove = { id: string; amount: number; kind: "earned" | "removed" | "redeemed" | "returned" | "adjusted"; created_at: string; order_number: number | null; note?: string | null; created_by_name?: string | null };
export const pointsMoveNames: Record<PointsMove["kind"], string> = {
  earned: "Ganados con tu compra",
  removed: "Quitados por una devolución",
  redeemed: "Usados en un pedido",
  returned: "Volvieron a tu cuenta",
  adjusted: "Ajuste de la tienda",
};

/** 1 punto por cada RD$100 facturados en productos. La base de datos lo calcula igual en "sync_earned_points". */
export const pointsFor = (amount: number) => Math.max(0, Math.floor(amount / 100));

export type Coupon = {
  id: string; code: string; kind: "percent" | "amount"; value: number; minimum: number; include_offers: boolean;
  starts_at: string; ends_at: string | null; max_uses: number | null; per_customer: number | null; is_active: boolean; uses: number; given: number;
};
export const couponValue = (coupon: Pick<Coupon, "kind" | "value">) => coupon.kind === "percent" ? `${Number(coupon.value)}% de descuento` : `${money(Number(coupon.value))} de descuento`;

/** Lo que devuelve "order_points": los que tiene el cliente, desde cuántos se usan y los de ese pedido. "received": ya lo recibió, y están en su saldo. */
export type OrderPoints = { balance: number; minimum: number; earns: number; received: boolean };
const many = (count: number) => `${count.toLocaleString("en-US")} Winky ${count === 1 ? "punto" : "puntos"}`;
/** Cada uno vale RD$1. */
export const pointsBalance = (balance: number) => `${many(balance)}${balance > 0 ? ` (${money(balance)})` : ""}`;
/** Para la pre-factura y la factura, en renglones cortos. "invoiced": ya es la factura, y lo de esa compra se cuenta como ganado aunque falte marcarla recibida. */
export function pointsLines({ balance, minimum, earns, received }: OrderPoints, invoiced: boolean) {
  if (invoiced) {
    const total = received ? balance : balance + earns;
    const left = minimum - total;
    return [
      ...(earns > 0 ? [`Con esta compra ganaste ${many(earns)}.`] : []),
      `Total acumulado: ${pointsBalance(total)}.`,
      left > 0 ? `Te faltan ${left.toLocaleString("en-US")} para empezar a usarlos.` : "Ya puedes usarlos como descuento en tu próxima compra.",
    ];
  }
  const missing = minimum - balance;
  return [
    `Tienes ${pointsBalance(balance)}.`,
    ...(earns > 0 ? [received ? `Con esta compra ganaste ${many(earns)}.` : `Con este pedido ganas ${many(earns)} más cuando lo recibas.`] : []),
    missing > 0 ? `Se usan desde ${minimum.toLocaleString("en-US")}: te faltan ${missing.toLocaleString("en-US")}.` : "Ya puedes usarlos como descuento en tu próxima compra.",
  ];
}
