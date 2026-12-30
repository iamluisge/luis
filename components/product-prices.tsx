import { profitProblem } from "@/lib/price-safety";

export const priceTiers = [{ from: 1, label: "1 a 2" }, { from: 3, label: "3 a 5" }, { from: 6, label: "6 a 11" }, { from: 12, label: "12 o más" }];
/** Tal como se escriben: el de al detalle y los cuatro al por mayor. */
export type SalePrices = { retail: string; wholesale: string[] };
export const belowCost = "Con el 5% de descuento de la factura, el precio más bajo quedaría al costo o por debajo. Sube los precios o revisa el costo.";

export const priceText = (value: number | null | undefined) => value == null ? "" : String(Number(value));
export const savedPrices = (product: { retail_price: number | null; inventory_wholesale_tiers: { min_quantity: number; price: number }[] } | null): SalePrices => ({
  retail: priceText(product?.retail_price),
  wholesale: priceTiers.map(({ from }) => priceText(product?.inventory_wholesale_tiers.find((tier) => tier.min_quantity === from)?.price)),
});
export const noPrices = ({ retail, wholesale }: SalePrices) => [retail, ...wholesale].every((price) => !price.trim());

/** Qué hay que corregir antes de guardarlos. */
export function pricesProblem({ retail, wholesale }: SalePrices, cost: number) {
  const all = [retail, ...wholesale].map(Number);
  if (all.some((price) => !(price > 0))) return "Escribe los cinco precios de venta.";
  if (all.some((price, index) => index > 1 && price > all[index - 1])) return "Al comprar más, el precio no puede subir. Revisa los precios al por mayor.";
  return profitProblem(all, cost);
}

/** "cost": para avisar mientras se escribe, sin esperar a guardar. */
export default function ProductPrices({ value, cost, onChange }: { value: SalePrices; cost: number; onChange: (value: SalePrices) => void }) {
  // Solo con los cinco puestos: a medio escribir, un 1 de «1,200» parecería muy barato.
  const prices = [value.retail, ...value.wholesale].map(Number);
  const problem = prices.every((price) => price > 0) ? profitProblem(prices, cost) : "";
  const field = (label: string, price: string, change: (price: string) => void) => (
    <label className="staff-field" key={label}>{label}<input type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={price} onChange={(event) => change(event.target.value)} /></label>
  );
  return (
    <>
    <div className="product-editor-row">
      {field("Al detalle", value.retail, (retail) => onChange({ ...value, retail }))}
      {priceTiers.map(({ label }, index) => field(`Por mayor, ${label}`, value.wholesale[index], (price) => onChange({ ...value, wholesale: value.wholesale.map((current, position) => position === index ? price : current) })))}
    </div>
    {problem && <p className="staff-error repeated-photo" role="alert">⚠️ {problem}</p>}
    </>
  );
}
