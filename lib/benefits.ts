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
