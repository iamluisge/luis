"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { departments } from "@/app/data/products";
import SupplierPicker from "@/components/supplier-picker";
import { genders, isGender } from "@/lib/store-sections";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Editable = {
  id: string;
  name: string;
  description: string;
  category: string | null;
  gender: string | null;
  cost_price: number | null;
  supplier: string | null;
  supplier_id?: string | null;
  retail_price: number | null;
  offer_price?: number | null;
  inventory_variants: { color: string; design: string; size: string }[];
  inventory_wholesale_tiers: { min_quantity: number; price: number }[];
};
type Kind = "color" | "design" | "size";

const kinds: { kind: Kind; title: string }[] = [{ kind: "color", title: "Colores" }, { kind: "design", title: "Diseños" }, { kind: "size", title: "Tallas" }];
const tiers = [{ from: 1, label: "1 a 2" }, { from: 3, label: "3 a 5" }, { from: 6, label: "6 a 11" }, { from: 12, label: "12 o más" }];
const problems: Record<string, string> = {
  PRICE_BELOW_COST: "Ningún precio de venta puede ser menor que el costo. Revisa el costo o los precios.",
  INVALID_PRICES: "Revisa los precios: al comprar más, el precio no puede subir.",
  SUPPLIER_REQUIRED: "Ese suplidor ya no está activo. Elige otro.",
  INVALID_NAME: "Revisa los nombres de los colores, diseños y tallas.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe. Recarga la página.",
};
const amount = (value: number | null | undefined) => value == null ? "" : String(Number(value));

/** Corrige un producto ya registrado. Solo se manda lo que cambió. */
export default function ProductEditor({ product, suppliers, onClose, onSaved }: {
  product: Editable;
  suppliers: { id: string; name: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description);
  const [category, setCategory] = useState(product.category ?? "");
  const [gender, setGender] = useState(product.gender ?? "");
  const [cost, setCost] = useState(amount(product.cost_price));
  const [supplierId, setSupplierId] = useState(product.supplier_id ?? "");
  const savedPrices = tiers.map(({ from }) => amount(product.inventory_wholesale_tiers.find((tier) => tier.min_quantity === from)?.price));
  const [retail, setRetail] = useState(amount(product.retail_price));
  const [prices, setPrices] = useState(savedPrices);
  /** Los nombres nuevos, por el nombre que tenían: «color:Rojo». */
  const [names, setNames] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const options = kinds.map(({ kind, title }) => ({ kind, title, values: [...new Set(product.inventory_variants.map((variant) => variant[kind]).filter(Boolean))] })).filter(({ values }) => values.length > 0);
  const known = departments.some((department) => department.categories.some((item) => item === product.category));

  async function save(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    const changes: Record<string, unknown> = {};
    if (name.trim() !== product.name) {
      if (name.trim().length < 2) return setErrorMessage("Escribe el nombre del producto.");
      changes.name = name.trim();
    }
    if (description.trim() !== product.description.trim()) changes.description = description.trim();
    if (category !== (product.category ?? "")) changes.category = category;
    if (gender !== (product.gender ?? "")) changes.gender = gender;
    const costChanged = cost !== amount(product.cost_price);
    if (costChanged) {
      if (!(Number(cost) > 0)) return setErrorMessage("El costo debe ser mayor que cero.");
      changes.costPrice = Number(cost);
    }
    if (supplierId && supplierId !== (product.supplier_id ?? "")) {
      if (!(Number(cost) > 0)) return setErrorMessage("Escribe también el costo.");
      changes.supplierId = supplierId;
    }
    const all = [retail, ...prices];
    if (all.some((price, index) => price !== [amount(product.retail_price), ...savedPrices][index])) {
      const values = prices.map(Number);
      if (all.some((price) => !(Number(price) > 0))) return setErrorMessage("Escribe los cinco precios de venta.");
      if (values.some((price, index) => index > 0 && price > values[index - 1])) return setErrorMessage("Al comprar más, el precio no puede subir. Revisa los precios al por mayor.");
      if (product.offer_price != null && Number(product.offer_price) >= Number(retail)) return setErrorMessage("Está en oferta: el precio al detalle debe ser mayor que el de la oferta. Quita antes la oferta en Ofertas.");
      changes.retail = Number(retail);
      changes.prices = values;
    }
    if ((costChanged || changes.retail) && all.some((price) => price && Number(price) < Number(cost))) return setErrorMessage(problems.PRICE_BELOW_COST);
    const renames: { kind: Kind; from: string; to: string }[] = [];
    for (const { kind, title, values } of options) {
      const next = values.map((value) => (names[`${kind}:${value}`] ?? value).trim());
      if (next.some((value) => !value)) return setErrorMessage(`No dejes vacío ningún nombre en ${title}.`);
      if (new Set(next.map((value) => value.toLowerCase())).size < next.length) return setErrorMessage(`En ${title} hay dos con el mismo nombre. Cada uno debe ser distinto.`);
      values.forEach((value, index) => { if (next[index] !== value) renames.push({ kind, from: value, to: next[index] }); });
    }
    if (renames.length > 0) changes.renames = renames;
    if (Object.keys(changes).length === 0) return onClose();

    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_update_product", { p_product: product.id, p_changes: changes });
    if (error) {
      console.error("No se pudo editar el producto.", error);
      setBusy(false);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228170000_edit_product.sql." : problems[error.message] ?? "No se pudo guardar. No se perdió nada: inténtalo otra vez.");
    }
    await onSaved();
  }

  return (
    <div className="staff-dialog">
      <form className="product-editor" role="dialog" aria-modal="true" aria-labelledby="edit-product-title" noValidate onSubmit={(event) => void save(event)}>
        <h2 id="edit-product-title">Editar producto</h2>
        <label className="staff-field">Nombre<input maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <div className="product-editor-row">
          <label className="staff-field">Costo (RD$)<input type="number" inputMode="decimal" min="0.01" step="0.01" value={cost} onChange={(event) => setCost(event.target.value)} /></label>
          <SupplierPicker label={product.supplier && !supplierId ? `Suplidor (ahora: ${product.supplier})` : "Suplidor"} suppliers={suppliers} value={supplierId} onChange={setSupplierId} />
        </div>
        <fieldset>
          <legend>Precios de venta (RD$)</legend>
          <div className="product-editor-row">
            <label className="staff-field">Al detalle<input type="number" inputMode="decimal" min="0.01" step="0.01" value={retail} onChange={(event) => setRetail(event.target.value)} /></label>
            {tiers.map(({ from, label }, index) => <label className="staff-field" key={from}>Por mayor, {label}<input type="number" inputMode="decimal" min="0.01" step="0.01" value={prices[index]} onChange={(event) => setPrices((current) => current.map((price, position) => position === index ? event.target.value : price))} /></label>)}
          </div>
        </fieldset>
        <div className="product-editor-row">
          <label className="staff-field">Categoría<select value={category} onChange={(event) => setCategory(event.target.value)}>
            {!known && <option value={product.category ?? ""}>{product.category ?? "Elige la categoría"}</option>}
            {departments.map((department) => <optgroup key={department.name} label={department.name}>{department.categories.map((item) => <option key={item}>{item}</option>)}</optgroup>)}
          </select></label>
          <label className="staff-field">Género<select value={gender} onChange={(event) => { if (isGender(event.target.value)) setGender(event.target.value); }}>
            <option value="" disabled>Sin marcar</option>
            {genders.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
          </select></label>
        </div>
        {options.map(({ kind, title, values }) => (
          <fieldset key={kind}>
            <legend>{title}</legend>
            <div className="product-editor-row">{values.map((value) => <label className="staff-field" key={value}><span className="visually-hidden">Nombre de {value}</span><input maxLength={60} value={names[`${kind}:${value}`] ?? value} onChange={(event) => setNames((current) => ({ ...current, [`${kind}:${value}`]: event.target.value }))} /></label>)}</div>
          </fieldset>
        ))}
        <label className="staff-field">Descripción<textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <p>Las cantidades se corrigen en <Link href="/admin/existencias">Existencias</Link>. El costo nuevo cuenta para las próximas ventas.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Cancelar</button></div>
      </form>
    </div>
  );
}
