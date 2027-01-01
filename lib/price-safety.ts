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

/** Lo más que se le sube normalmente al costo, en por ciento. De ahí en adelante se pregunta antes de guardar. Él pone 85% al detalle y 40% en el primero al por mayor. */
const mostRetail = 90;
const mostWholesale = 50;
/** El precio más alto que no pregunta nada, redondeado hacia arriba de 5 en 5 pesos: si no, lo barato no se podría redondear. */
const highestPrice = (cost: number, percent: number) => Math.ceil(Math.round(cost * 100) * (100 + percent) / 50_000) * 5;

/** Qué pasa si un precio es demasiado alto para el costo: uno de los dos puede estar mal escrito. Solo avisa: quien administra decide si lo guarda así. */
export function overpriceProblem(retail: number, wholesale: number, cost: number) {
  if (!(cost > 0)) return "";
  for (const [name, price, percent] of [["al detalle", retail, mostRetail], ["al por mayor de 1 a 2", wholesale, mostWholesale]] as const) {
    const highest = highestPrice(cost, percent);
    if (price > highest) return `El precio ${name} (${money(price)}) está muy alto para un costo de ${money(cost)}: le estás subiendo un ${Math.round((price / cost - 1) * 100).toLocaleString("es-DO")}% y lo normal es hasta un ${percent}% (${money(highest)}). Revisa el costo y el precio: uno de los dos puede estar mal escrito.`;
  }
  return "";
}

/** En una compra el costo sí puede bajar de verdad: solo se pregunta si el precio pasa de 3 veces ese costo. */
export function costProblem(retail: number, cost: number) {
  if (!(retail > 0) || !(cost > 0) || retail <= cost * 3) return "";
  return `El costo de ${money(cost)} está muy bajo para un producto que vendes a ${money(retail)}. Revísalo: parece que le falta un número.`;
}

/** Qué pasa si el precio más barato, con el 5% de la factura, sale al costo o por menos: eso nunca se guarda. "prices": el de al detalle y después los de al por mayor. */
export function profitProblem(prices: number[], cost: number) {
  const valid = prices.filter((price) => price > 0);
  if (valid.length === 0 || !(cost > 0)) return "";
  const cheapest = Math.min(...valid);
  if (keepsProfit(cheapest, cost)) return "";
  return `El precio más bajo es ${money(cheapest)}. Con el 5% de descuento de la factura, el cliente pagaría ${money(afterDiscount(cheapest))} y te costó ${money(cost)}: no ganarías nada o perderías dinero. Ningún precio puede ser menor de ${money(lowestPrice(cost))}.`;
}

const tierNames = ["1 a 2", "3 a 5", "6 a 11", "12 o más"];
/**
 * Mientras más compra el cliente, más barato le sale: cada precio al por mayor tiene que ser menor que el anterior, y ninguno mayor que el de al detalle.
 * Compara los que ya están puestos. "typing": el que se está escribiendo (0 es el de al detalle); con las cifras a medias todavía no se le exige ser el más alto.
 */
export function orderProblem(retail: number, wholesale: number[], typing = -1) {
  const all = [retail, ...wholesale];
  const problems: { place: number; text: string }[] = [];
  for (let place = 1; place < all.length; place += 1) {
    if (!(all[place] > 0)) continue;
    const before = [place - 1, 0].find((index) => index < place && all[index] > 0 && index !== typing && (index === 0 ? all[place] > all[0] : all[place] >= all[index]));
    if (before === undefined) continue;
    const name = `El precio al por mayor de ${tierNames[place - 1]} (${money(all[place])})`;
    problems.push({ place, text: before === 0
      ? `${name} no puede ser más alto que el precio al detalle (${money(all[0])}).`
      : `${name} debe ser menor que el de ${tierNames[before - 1]} (${money(all[before])}): mientras más compra el cliente, más barato le sale.` });
  }
  return problems;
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
