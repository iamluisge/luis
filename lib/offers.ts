export type OfferKind = "offer" | "clearance";
export const offerNames: Record<OfferKind, string> = { offer: "Oferta", clearance: "Liquidación" };

type Offered = { offer_price: number | null; offer_kind: OfferKind; offer_starts_at: string | null; offer_ends_at: string | null };
export const offerColumns = "offer_price, offer_kind, offer_starts_at, offer_ends_at";

export type OfferState = "scheduled" | "active" | "ended";
export function stateOfDates(starts: string | null, ends: string | null): OfferState {
  const now = Date.now();
  if (starts && new Date(starts).getTime() > now) return "scheduled";
  return ends && new Date(ends).getTime() <= now ? "ended" : "active";
}

/** El precio de oferta, solo si vale en este momento. La base de datos hace lo mismo en "current_offer". */
export const offerOf = (product: Offered) => product.offer_price !== null && stateOfDates(product.offer_starts_at, product.offer_ends_at) === "active" ? Number(product.offer_price) : null;

/** Las ofertas al por mayor que valen ahora, por producto. Las entrega "customer_prices" solo a quien compra al por mayor. */
export type WholesaleOffers = Record<string, { price: number; kind: OfferKind; ends_at: string | null }>;

/** Lo que devuelve "current_promotions". */
export type Promotion = { id: string; name: string; buy_quantity: number; products: string[]; gift_product_id: string; gift: string; gift_quantity: number; gift_price: number; ends_at: string | null };
/** Lo que un combo le rebaja a un pedido; "missing" es lo que se ganó y falta agregar. */
export type AppliedPromotion = { id: string; name: string; product_id: string; units: number; missing: number; amount: number };
