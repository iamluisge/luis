"use client";

import { useState } from "react";
import type { Product } from "@/app/data/products";
import type { Translate } from "@/lib/i18n";
import { mixProducts } from "@/lib/mix-products";

// El nombre de cada orden es también su texto; se traduce en lib/i18n.ts.
const sorts = ["Variados", "Más nuevos", "Más vendidos", "Precio: menor a mayor", "Precio: mayor a menor", "Nombre: A a la Z", "Nombre: Z a la A"] as const;
type Sort = (typeof sorts)[number];
export type CatalogView = { sort: Sort; colors: string[]; sizes: string[]; min: string; max: string; available: boolean };
export const initialView: CatalogView = { sort: "Variados", colors: [], sizes: [], min: "", max: "", available: false };
/** En la página principal salen salteados, y en cada sección, del más nuevo al más viejo; si el cliente eligió otro orden, se queda. */
export const sortFor = (sort: Sort, atHome: boolean): Sort => sort === "Variados" || sort === "Más nuevos" ? (atHome ? "Variados" : "Más nuevos") : sort;
const withoutFilters = { colors: [], sizes: [], min: "", max: "", available: false };

const popularity = ["Más vendido", "Se vende rápido", "En tendencia"];
const rankOf = (product: Product) => {
  const rank = popularity.findIndex((badge) => product.badges?.includes(badge));
  return rank === -1 ? popularity.length : rank;
};

/** Los salteados cambian cada vez que se abre la página, no mientras se mira. */
const seed = Math.floor(Math.random() * 2 ** 31);

/** Los productos llegan del más nuevo al más viejo; ordenar no cambia ese orden entre iguales. */
export function applyView(products: Product[], view: CatalogView, priceOf: (product: Product) => number, t: Translate) {
  const { colors, sizes, sort } = view;
  const shown = products.filter((product) => {
    const price = priceOf(product);
    if (view.min && price < Number(view.min)) return false;
    if (view.max && price > Number(view.max)) return false;
    if (colors.length === 0 && sizes.length === 0 && !view.available) return true;
    // La misma opción tiene que cumplirlo todo: no sirve un rojo agotado y otro color disponible.
    return (product.variants ?? []).some((variant) =>
      (colors.length === 0 || colors.includes(variant.color)) &&
      (sizes.length === 0 || sizes.includes(variant.size)) &&
      (!view.available || variant.stock > 0));
  });
  if (sort === "Variados") return mixProducts(shown, seed);
  if (sort === "Más nuevos") return shown;
  const byName = (first: Product, second: Product) => t(first.name).localeCompare(t(second.name), "es", { numeric: true });
  const compare: Record<Exclude<Sort, "Variados" | "Más nuevos">, (first: Product, second: Product) => number> = {
    "Más vendidos": (first, second) => rankOf(first) - rankOf(second),
    "Precio: menor a mayor": (first, second) => priceOf(first) - priceOf(second),
    "Precio: mayor a menor": (first, second) => priceOf(second) - priceOf(first),
    "Nombre: A a la Z": byName,
    "Nombre: Z a la A": (first, second) => byName(second, first),
  };
  return shown.sort(compare[sort]);
}

type Props = {
  /** Lo que hay en la sección, antes de filtrar: de ahí salen los colores y las tallas. */
  products: Product[];
  count: number;
  view: CatalogView;
  onChange: (view: CatalogView) => void;
  categories: readonly string[];
  category: string;
  onCategory: (category: string) => void;
  columns: 3 | 4;
  onColumns: (columns: 3 | 4) => void;
  t: Translate;
};

export default function CatalogTools({ products, count, view, onChange, categories, category, onCategory, columns, onColumns, t }: Props) {
  const [open, setOpen] = useState(false);
  const options = (field: "color" | "size", chosen: string[]) =>
    [...new Set([...chosen, ...products.flatMap((product) => (product.variants ?? []).map((variant) => variant[field]))])]
      .filter(Boolean).sort((first, second) => t(first).localeCompare(t(second), "es", { numeric: true }));
  const active = view.colors.length + view.sizes.length + (view.min || view.max ? 1 : 0) + (view.available ? 1 : 0) + (category === "Todo" ? 0 : 1);
  const toggle = (list: string[], name: string) => list.includes(name) ? list.filter((item) => item !== name) : [...list, name];
  const chips = (label: string, names: string[], chosen: string[], onToggle: (name: string) => void) => names.length > 0 && (
    <fieldset>
      <legend>{t(label)}</legend>
      <div className="catalog-chips">
        {names.map((name) => <button key={name} type="button" aria-pressed={chosen.includes(name)} onClick={() => onToggle(name)}>{t(name)}</button>)}
      </div>
    </fieldset>
  );

  return (
    <>
      <div className="catalog-tools">
        <button className="catalog-pill" type="button" aria-expanded={open} aria-controls="catalog-filters" onClick={() => setOpen(!open)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 8h9M18 8h3M3 16h3M12 16h9" /><circle cx="15" cy="8" r="2.6" /><circle cx="9" cy="16" r="2.6" /></svg>
          {t(open ? "Ocultar filtros" : "Mostrar filtros")}{active > 0 && <b>{active}</b>}
        </button>
        <span className="catalog-count" role="status">{t(count === 1 ? "(1 artículo)" : "({count} artículos)", { count })}</span>
        <div className="catalog-columns" role="group" aria-label={t("Tamaño de las fotos")}>
          {([3, 4] as const).map((amount) => (
            <button key={amount} type="button" aria-pressed={columns === amount} aria-label={t("Ver {count} por fila", { count: amount })} title={t("Ver {count} por fila", { count: amount })} onClick={() => onColumns(amount)}>
              {Array.from({ length: amount }, (_, index) => <i key={index} />)}
            </button>
          ))}
        </div>
        <label className="catalog-pill catalog-sort">
          <select aria-label={t("Ordenar por")} value={view.sort} onChange={(event) => onChange({ ...view, sort: event.target.value as Sort })}>
            {sorts.map((sort) => <option key={sort} value={sort}>{t(sort)}</option>)}
          </select>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8 19V5M4 9l4-4 4 4M16 5v14M12 15l4 4 4-4" /></svg>
        </label>
      </div>
      {open && (
        <div className="catalog-filters" id="catalog-filters">
          {categories.length > 2 && chips("Categoría", [...categories], [category], onCategory)}
          {chips("Color", options("color", view.colors), view.colors, (name) => onChange({ ...view, colors: toggle(view.colors, name) }))}
          {chips("Talla", options("size", view.sizes), view.sizes, (name) => onChange({ ...view, sizes: toggle(view.sizes, name) }))}
          <fieldset>
            <legend>{t("Precio (RD$)")}</legend>
            <div className="catalog-prices">
              <input type="number" inputMode="numeric" min={0} aria-label={t("Desde")} placeholder={t("Desde")} value={view.min} onChange={(event) => onChange({ ...view, min: event.target.value })} />
              <input type="number" inputMode="numeric" min={0} aria-label={t("Hasta")} placeholder={t("Hasta")} value={view.max} onChange={(event) => onChange({ ...view, max: event.target.value })} />
            </div>
          </fieldset>
          <label className="catalog-available"><input type="checkbox" checked={view.available} onChange={(event) => onChange({ ...view, available: event.target.checked })} /> {t("Solo lo que está disponible")}</label>
          {active > 0 && <button className="catalog-clear" type="button" onClick={() => { onChange({ ...view, ...withoutFilters }); onCategory("Todo"); }}>{t("Quitar filtros")}</button>}
        </div>
      )}
    </>
  );
}
