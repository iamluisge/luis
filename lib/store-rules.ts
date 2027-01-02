/** Las reglas de venta que usan la tienda y el servidor. La base de datos aplica las mismas en "price_order". */
export const promotionMinimum = 10_000;
export const promotionPercent = 5;
/** Desde cuántos artículos, iguales o distintos, todo sale al por mayor. */
export const wholesaleMinimum = 6;

/**
 * De qué es el descuento de un pedido. El de la tienda es el 5% de lo que no está en oferta; si el monto no sale de ahí, lo puso la administración.
 * "lines" es lo que suma cada artículo y "promo", lo que ya rebajaron los combos.
 */
export function discountName(discount: number, lines: number[], promo: number) {
  const special = { label: "Descuento especial", reason: "" };
  // Lo que está en oferta no cuenta: se prueba con unos artículos y sin otros, en centavos.
  let sums = new Set([0]);
  for (const line of lines) {
    const cents = Math.round(line * 100);
    sums = new Set([...sums].flatMap((sum) => [sum, sum + cents]));
    if (sums.size > 20_000) break;
  }
  const fits = sums.size > 20_000 || [...sums].some((sum) => Math.abs((sum - promo * 100) * promotionPercent / 100 - discount * 100) <= 1);
  if (!fits) return special;
  const reached = discount * 100 / promotionPercent >= promotionMinimum - .2;
  return { label: `Descuento ${promotionPercent}%`, reason: reached ? `Por comprar RD$${promotionMinimum.toLocaleString("en-US")} o más` : "" };
}

/** Cuál de los 4 precios al por mayor toca: depende de cuántas unidades de ese producto se llevan. */
export const tierFor = (units: number) => units >= 12 ? 3 : units >= 6 ? 2 : units >= 3 ? 1 : 0;
