import { useState, type KeyboardEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { orderProblem, overpriceProblem, profitProblem } from "@/lib/price-safety";

export const priceTiers = [{ from: 1, label: "1 a 2" }, { from: 3, label: "3 a 5" }, { from: 6, label: "6 a 11" }, { from: 12, label: "12 o más" }];
/** Tal como se escriben: el de al detalle y los cuatro al por mayor. */
export type SalePrices = { retail: string; wholesale: string[] };
export const belowCost = "Con el 5% de descuento de la factura, el precio más bajo quedaría al costo o por debajo. Sube los precios o revisa el costo.";

export const priceTooHigh = "Falta un paso: ejecuta en Supabase el archivo 20270101050000_price_warning.sql.";
/** El precio o el costo parecen mal escritos: quien administra decide si se guarda así. */
export const keepStrangePrice = (problem: string, name?: string) => askConfirm({ title: "¿De verdad quieres guardarlo así?", text: `${name ? `${name}: ` : ""}${problem}`, confirm: "Sí, guardarlo así" });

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
  const [wrong] = orderProblem(all[0], all.slice(1));
  if (wrong) return wrong.text;
  return profitProblem(all, cost);
}

/** Enter pasa al precio siguiente, con lo que tenga ya seleccionado para escribir encima. Devuelve si había otro. */
export function nextPrice(event: KeyboardEvent<HTMLElement>) {
  if (event.key !== "Enter" || !(event.target instanceof HTMLInputElement)) return false;
  const inputs = [...event.currentTarget.querySelectorAll<HTMLInputElement>("input[type=number]")];
  const next = inputs[inputs.indexOf(event.target) + 1];
  if (!next) return false;
  event.preventDefault();
  next.focus();
  next.select();
  return true;
}

/** "cost": para avisar mientras se escribe, sin esperar a guardar. */
export default function ProductPrices({ value, cost, onChange }: { value: SalePrices; cost: number; onChange: (value: SalePrices) => void }) {
  // Solo con los cinco puestos: a medio escribir, un 1 de «1,200» parecería muy barato.
  const prices = [value.retail, ...value.wholesale].map(Number);
  const [typing, setTyping] = useState(-1);
  const wrong = orderProblem(prices[0], prices.slice(1), typing);
  const problem = wrong.length > 0 ? wrong.map(({ text }) => text).join(" ") : prices.every((price) => price > 0) ? profitProblem(prices, cost) || overpriceProblem(prices[0], prices[1], cost) : "";
  const field = (place: number, label: string, price: string, change: (price: string) => void) => (
    <label className="staff-field" key={label}>{label}<input type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" value={price} aria-invalid={wrong.some((item) => item.place === place)} onFocus={() => setTyping(place)} onBlur={() => setTyping(-1)} onChange={(event) => change(event.target.value)} /></label>
  );
  return (
    <>
    {/* En el último, Enter no hace nada: así no se guarda el producto a medio llenar. */}
    <div className="product-editor-row" onKeyDown={(event) => { if (!nextPrice(event) && event.key === "Enter") event.preventDefault(); }}>
      {field(0, "Al detalle", value.retail, (retail) => onChange({ ...value, retail }))}
      {priceTiers.map(({ label }, index) => field(index + 1, `Por mayor, ${label}`, value.wholesale[index], (price) => onChange({ ...value, wholesale: value.wholesale.map((current, position) => position === index ? price : current) })))}
    </div>
    {problem && <p className="staff-error repeated-photo" role="alert">⚠️ {problem}</p>}
    </>
  );
}
