"use client";

import { useState } from "react";
import type { Product } from "@/app/data/products";
import type { Translate } from "@/lib/i18n";
import { mixProducts } from "@/lib/mix-products";

// El nombre de cada orden es también su texto; se traduce en lib/i18n.ts.
const sorts = ["Variados", "Más nuevos", "Más vendidos", "Precio: menor a mayor", "Precio: mayor a menor", "Nombre: A a la Z", "Nombre: Z a la A"] as const;
type Sort = (typeof sorts)[number];
type Stock = "all" | "in" | "out";
/** "sizes" no tiene botones aquí: se llega desde «Ver artículos parecidos en esa talla». */
export type CatalogView = { sort: Sort; sizes: string[]; min: string; max: string; stock: Stock; offers: boolean };
export const initialView: CatalogView = { sort: "Variados", sizes: [], min: "", max: "", stock: "all", offers: false };
/** En la página principal salen salteados, y en cada sección, del más nuevo al más viejo; si el cliente eligió otro orden, se queda. */
export const sortFor = (sort: Sort, atHome: boolean): Sort => sort === "Variados" || sort === "Más nuevos" ? (atHome ? "Variados" : "Más nuevos") : sort;
const withoutFilters: Omit<CatalogView, "sort"> = { sizes: [], min: "", max: "", stock: "all", offers: false };

const ranges = [["Menos de RD$500", "", "500"], ["RD$500 a RD$1,000", "500", "1000"], ["RD$1,000 a RD$3,000", "1000", "3000"], ["Más de RD$3,000", "3000", ""]] as const;
const stocks: [Stock, string][] = [["all", "Todo"], ["in", "En existencia"], ["out", "Agotado"]];

const popularity = ["Más vendido", "Se vende rápido", "En tendencia"];
const rankOf = (product: Product) => {
  const rank = popularity.findIndex((badge) => product.badges?.includes(badge));
  return rank === -1 ? popularity.length : rank;
};

/** Los salteados cambian cada vez que se abre la página, no mientras se mira. */
const seed = Math.floor(Math.random() * 2 ** 31);

/** Los productos llegan del más nuevo al más viejo; ordenar no cambia ese orden entre iguales. */
export function applyView(products: Product[], view: CatalogView, priceOf: (product: Product) => number, t: Translate) {
  const { sizes, sort, stock } = view;
  const shown = products.filter((product) => {
    const price = priceOf(product);
    if (view.min && price < Number(view.min)) return false;
    if (view.max && price > Number(view.max)) return false;
    if (view.offers && product.offerPrice === undefined) return false;
    const variants = product.variants ?? [];
    if (stock === "out") return !variants.some((variant) => variant.stock > 0);
    if (sizes.length === 0 && stock === "all") return true;
    // La misma opción tiene que cumplirlo todo: no sirve esa talla agotada y otra disponible.
    return variants.some((variant) => (sizes.length === 0 || sizes.includes(variant.size)) && (stock === "all" || variant.stock > 0));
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
  count: number;
  view: CatalogView;
  onChange: (view: CatalogView) => void;
  category: string;
  onCategory: (category: string) => void;
  columns: 3 | 4;
  onColumns: (columns: 3 | 4) => void;
  t: Translate;
};

export default function CatalogTools({ count, view, onChange, category, onCategory, columns, onColumns, t }: Props) {
  const [open, setOpen] = useState(false);
  const active = view.sizes.length + (view.min || view.max ? 1 : 0) + (view.stock === "all" ? 0 : 1) + (view.offers ? 1 : 0) + (category === "Todo" ? 0 : 1);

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
          <fieldset>
            <legend>{t("Existencia")}</legend>
            <div className="catalog-chips">{stocks.map(([stock, label]) => <button key={stock} type="button" aria-pressed={view.stock === stock} onClick={() => onChange({ ...view, stock })}>{t(label)}</button>)}</div>
          </fieldset>
          <fieldset>
            <legend>{t("Ofertas")}</legend>
            <div className="catalog-chips"><button type="button" aria-pressed={view.offers} onClick={() => onChange({ ...view, offers: !view.offers })}>{t("Solo en oferta")}</button></div>
          </fieldset>
          <fieldset>
            <legend>{t("Precio (RD$)")}</legend>
            <div className="catalog-prices catalog-chips">
              {ranges.map(([label, min, max]) => {
                const chosen = view.min === min && view.max === max;
                return <button key={label} type="button" aria-pressed={chosen} onClick={() => onChange({ ...view, min: chosen ? "" : min, max: chosen ? "" : max })}>{t(label)}</button>;
              })}
              <span>
                <input type="number" inputMode="numeric" min={0} aria-label={t("Desde")} placeholder={t("Desde")} value={view.min} onChange={(event) => onChange({ ...view, min: event.target.value })} />
                <input type="number" inputMode="numeric" min={0} aria-label={t("Hasta")} placeholder={t("Hasta")} value={view.max} onChange={(event) => onChange({ ...view, max: event.target.value })} />
              </span>
            </div>
          </fieldset>
          {(category !== "Todo" || view.sizes.length > 0) && (
            <fieldset>
              <legend>{t("Elegido")}</legend>
              <div className="catalog-chips">
                {category !== "Todo" && <button type="button" aria-pressed="true" onClick={() => onCategory("Todo")}>{t(category)} ✕</button>}
                {view.sizes.map((size) => <button key={size} type="button" aria-pressed="true" onClick={() => onChange({ ...view, sizes: view.sizes.filter((one) => one !== size) })}>{t("Talla")}: {size} ✕</button>)}
              </div>
            </fieldset>
          )}
          {active > 0 && <button className="catalog-clear" type="button" onClick={() => { onChange({ ...view, ...withoutFilters }); onCategory("Todo"); }}>{t("Quitar filtros")}</button>}
        </div>
      )}
    </>
  );
}
