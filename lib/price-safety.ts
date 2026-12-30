/** El descuento que se le hace a la factura completa. Los productos en oferta no lo llevan. */
const invoiceDiscount = 5;
const money = (amount: number) => new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP", maximumFractionDigits: 2, minimumFractionDigits: 0 }).format(amount);
const afterDiscount = (price: number) => Math.round(price * (100 - invoiceDiscount)) / 100;

/** Si, después del 5% de la factura, todavía queda por encima del costo. */
export const keepsProfit = (price: number, cost: number) => afterDiscount(price) > cost;

/** El menor precio, en pesos completos, que todavía deja ganancia. */
function lowestPrice(cost: number) {
  let price = Math.max(1, Math.floor(cost / (1 - invoiceDiscount / 100)));
  while (!keepsProfit(price, cost)) price += 1;
  return price;
}

/** Qué pasa si el precio más barato, con el 5% de la factura, sale al costo o por menos. */
export function profitProblem(prices: number[], cost: number) {
  const valid = prices.filter((price) => price > 0);
  if (valid.length === 0 || !(cost > 0)) return "";
  const cheapest = Math.min(...valid);
  if (keepsProfit(cheapest, cost)) return "";
  return `El precio más bajo es ${money(cheapest)}. Con el 5% de descuento de la factura, el cliente pagaría ${money(afterDiscount(cheapest))} y te costó ${money(cost)}: no ganarías nada o perderías dinero. Ningún precio puede ser menor de ${money(lowestPrice(cost))}.`;
}

/** Qué pasa si la oferta deja el producto al costo o por menos, y hasta cuánto se puede rebajar. */
export function offerProblem(offer: number, normal: number, cost: number) {
  if (!(offer > 0) || !(cost > 0) || offer > cost) return "";
  // En descuentos completos: el mayor que todavía queda por encima del costo.
  let most = Math.floor((1 - cost / normal) * 100);
  while (most > 0 && offerPrice(normal, most) <= cost) most -= 1;
  const result = offer < cost ? `perderías ${money(Math.round((cost - offer) * 100) / 100)} en cada uno` : "no ganarías nada";
  return `No se puede poner esta oferta: quedaría en ${money(offer)} y te costó ${money(cost)}, así que ${result}. ${most > 0 ? `El descuento debe ser de ${most}% o menos (${money(offerPrice(normal, most))}).` : "Este producto no aguanta ningún descuento con su costo de ahora."}`;
}

export const offerPrice = (normal: number, percent: number) => Math.round(normal * (100 - percent)) / 100;
