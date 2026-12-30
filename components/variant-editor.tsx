"use client";

import { useState, type FormEvent } from "react";
import { newId } from "@/lib/new-id";
import { clothingSizes } from "@/components/product-options";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type EditableVariant = { id: string; color: string; design: string; size: string; stock: number };
type Row = { key: string; id?: string; was?: number; color: string; design: string; size: string; stock: string };

const problems: Record<string, string> = {
  STOCK_CHANGED: "Se vendió o llegó mercancía de este producto mientras lo editabas. Cierra, recarga la página y hazlo otra vez.",
  VARIANT_HAS_HISTORY: "Una de las que quitaste ya tiene compras o ventas, y hace falta para las facturas. Déjala con cantidad 0.",
  INVALID_VARIANTS: "Revisa las tallas, los colores y las cantidades: no puede haber dos iguales.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe. Recarga la página.",
};
const nameOf = (row: Row) => [row.color, row.design, row.size].map((text) => text.trim()).filter(Boolean).join(" · ") || "Única opción";

/** Agrega, quita o corrige tallas, colores, diseños y cantidades de un producto ya registrado. */
export default function VariantEditor({ product, onClose, onSaved }: { product: { id: string; name: string; inventory_variants: EditableVariant[] }; onClose: () => void; onSaved: () => Promise<void> }) {
  const [rows, setRows] = useState<Row[]>(() => product.inventory_variants.map((variant) => ({ ...variant, key: variant.id, was: variant.stock, stock: String(variant.stock) })));
  const [sizes, setSizes] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const before = product.inventory_variants.reduce((total, variant) => total + variant.stock, 0);
  const typed = sizes.split(/[,;\n]+/).map((size) => size.trim()).filter(Boolean);
  const toggleSize = (size: string) => setSizes((typed.includes(size) ? typed.filter((other) => other !== size) : [...typed, size]).join(", "));
  const total = rows.reduce((sum, row) => sum + (Number(row.stock) || 0), 0);
  const change = (key: string, next: Partial<Row>) => setRows((current) => current.map((row) => row.key === key ? { ...row, ...next } : row));

  /** Le pone las tallas a cada color. La que no tenía talla se queda con la primera, con su cantidad y su código de barra. */
  function putSizes() {
    const wanted = [...new Map(typed.map((size) => [size.toLowerCase(), size])).values()];
    if (wanted.length === 0) return setErrorMessage("Escribe las tallas separadas por coma, por ejemplo: S, M, L, XL.");
    setErrorMessage("");
    setRows((current) => {
      const groups = new Map<string, Row[]>();
      for (const row of current) {
        const key = JSON.stringify([row.color.trim().toLowerCase(), row.design.trim().toLowerCase()]);
        groups.set(key, [...groups.get(key) ?? [], row]);
      }
      return [...groups.values()].flatMap((group) => {
        const missing = wanted.filter((size) => !group.some((row) => row.size.trim().toLowerCase() === size.toLowerCase()));
        const kept = group.map((row) => row.size.trim() || missing.length === 0 ? row : { ...row, size: missing.shift()! });
        return [...kept, ...missing.map((size) => ({ key: newId(), color: group[0].color, design: group[0].design, size, stock: "0" }))];
      });
    });
    setSizes("");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    if (rows.length === 0) return setErrorMessage("El producto debe tener al menos una opción.");
    if (rows.some((row) => !/^\d{1,6}$/.test(row.stock.trim()) || Number(row.stock) > 100_000)) return setErrorMessage("Escribe la cantidad de cada una, con números enteros. Si no hay, pon 0.");
    const seen = new Set<string>();
    for (const row of rows) {
      const key = JSON.stringify([row.color, row.design, row.size].map((text) => text.trim().toLowerCase()));
      if (seen.has(key)) return setErrorMessage(`«${nameOf(row)}» está dos veces. Cambia una o quítala.`);
      seen.add(key);
    }
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_save_variants", { p_product: product.id, p_variants: rows.map(({ id, was, color, design, size, stock }) => ({ id, was, color: color.trim(), design: design.trim(), size: size.trim(), stock: Number(stock) })) });
    if (error) {
      console.error("No se pudieron guardar las tallas.", error);
      setBusy(false);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228280000_edit_variants.sql." : problems[error.message] ?? "No se pudo guardar. No se perdió nada: inténtalo otra vez.");
    }
    await onSaved();
  }

  return (
    <div className="staff-dialog">
      <form className="product-editor variant-editor" role="dialog" aria-modal="true" aria-labelledby="variant-editor-title" noValidate onSubmit={(event) => void save(event)}>
        <h2 id="variant-editor-title">Tallas, colores y cantidades</h2>
        <p>{product.name}</p>
        <div className="variant-sizes">
          <div className="option-choices" role="group" aria-label="Tallas de ropa">{clothingSizes.map((size) => <button key={size} type="button" aria-pressed={typed.includes(size)} onClick={() => toggleSize(size)}>{size}</button>)}</div>
          <label className="staff-field">Toca las tallas o escríbelas<input maxLength={300} placeholder="S, M, L, XL" value={sizes} onChange={(event) => setSizes(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); putSizes(); } }} /></label>
          <button className="staff-button" type="button" onClick={putSizes}>Poner tallas</button>
        </div>
        <ul className="variant-rows">
          <li aria-hidden="true"><span>Color</span><span>Diseño</span><span>Talla</span><span>Cantidad</span><span /></li>
          {rows.map((row) => (
            <li key={row.key}>
              <input aria-label="Color" maxLength={60} placeholder="Color" value={row.color} onChange={(event) => change(row.key, { color: event.target.value })} />
              <input aria-label="Diseño" maxLength={60} placeholder="Diseño" value={row.design} onChange={(event) => change(row.key, { design: event.target.value })} />
              <input aria-label="Talla" maxLength={60} placeholder="Talla" value={row.size} onChange={(event) => change(row.key, { size: event.target.value })} />
              <input aria-label={`Cantidad de ${nameOf(row)}`} type="number" inputMode="numeric" min={0} step={1} value={row.stock} onFocus={(event) => event.target.select()} onChange={(event) => change(row.key, { stock: event.target.value })} />
              <button type="button" aria-label={`Quitar ${nameOf(row)}`} title="Quitar" onClick={() => setRows((current) => current.filter((item) => item.key !== row.key))}>✕</button>
            </li>
          ))}
        </ul>
        <button className="staff-button is-light" type="button" onClick={() => setRows((current) => [...current, { key: newId(), color: "", design: "", size: "", stock: "0" }])}>+ Agregar otra</button>
        <p className={total === before ? undefined : "voucher-warning"} role="status">Total: {total} {total === 1 ? "unidad" : "unidades"}{total !== before && ` · antes había ${before}`}</p>
        <p>La cantidad es lo que hay para vender. Si un cliente lo tiene apartado, corrígela en Ajustes de inventario.</p>
        <p>Cada talla nueva lleva su propio código de barra: imprime sus etiquetas en Códigos de barra.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </form>
    </div>
  );
}
