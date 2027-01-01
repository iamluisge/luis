"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { reportBackground } from "@/lib/background-error";
import { catalogScreen, keep, recall } from "@/lib/panel-memory";
import { nextPrice } from "@/components/product-prices";
import { orderProblem, profitProblem } from "@/lib/price-safety";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type PricedProduct = {
  id: string;
  name: string;
  retail_price: number | null;
  web_wanted: boolean;
  needs_data: boolean;
  cost_price: number | null;
  offer_price: number | null;
  wholesale_offer_price: number | null;
  inventory_wholesale_tiers: { min_quantity: number; price: number }[];
};

const tiers = [
  { from: 1, label: "Precio 1", range: "1 a 2" },
  { from: 3, label: "Precio 2", range: "3 a 5" },
  { from: 6, label: "Precio 3", range: "6 a 11" },
  { from: 12, label: "Precio 4", range: "12 o más" },
] as const;
const pageSize = 30;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const money = (amount: number) => new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP" }).format(amount);

const byName = (products: PricedProduct[] | undefined) => products ? [...products].sort((first, second) => first.name.localeCompare(second.name, "es", { numeric: true })) : null;

/** Qué tienen mal los precios guardados: suben en vez de bajar, o no dejan ganancia. */
function savedProblem(product: PricedProduct) {
  if (product.retail_price === null) return "";
  const retail = Number(product.retail_price);
  const values = tiers.map(({ from }) => Number(product.inventory_wholesale_tiers.find((tier) => tier.min_quantity === from)?.price ?? 0));
  return orderProblem(retail, values).map(({ text }) => text).join(" ") || profitProblem([retail, ...values], Number(product.cost_price));
}

function PriceRow({ product, onSaved }: { product: PricedProduct; onSaved: (product: PricedProduct) => void }) {
  const supabase = getSupabaseBrowserClient();
  const [retail, setRetail] = useState(product.retail_price === null ? "" : String(Number(product.retail_price)));
  const [prices, setPrices] = useState<string[]>(() => tiers.map((tier) => {
    const saved = product.inventory_wholesale_tiers.find((item) => item.min_quantity === tier.from);
    return saved ? String(Number(saved.price)) : "";
  }));
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const [busy, setBusy] = useState(false);
  const [typing, setTyping] = useState(-1);
  const wrong = orderProblem(Number(retail), prices.map(Number), typing);
  const loses = typing < 0 ? profitProblem([Number(retail), ...prices.map(Number)], Number(product.cost_price)) : "";

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const retailPrice = Number(retail);
    const values = prices.map(Number);
    const fail = (text: string) => setMessage({ text, failed: true });
    if ([retailPrice, ...values].some((price) => !Number.isFinite(price) || price <= 0)) return fail("Escribe los cinco precios.");
    const [disordered] = orderProblem(retailPrice, values);
    if (disordered) return fail(disordered.text);
    const tooLow = profitProblem([retailPrice, ...values], Number(product.cost_price));
    if (tooLow) return fail(tooLow);
    if (product.offer_price !== null && Number(product.offer_price) >= retailPrice) return fail(`Está en oferta a ${money(Number(product.offer_price))}: el precio al detalle debe ser mayor. Quita antes la oferta en Ofertas.`);
    if (product.wholesale_offer_price != null && Number(product.wholesale_offer_price) >= values[0]) return fail(`Está en oferta al por mayor a ${money(Number(product.wholesale_offer_price))}: el precio 1 al por mayor debe ser mayor. Quita antes la oferta en Ofertas.`);
    setBusy(true);
    setMessage(null);
    const { error } = await supabase.rpc("admin_set_product_prices", { p_product: product.id, p_retail: retailPrice, p_prices: values });
    setBusy(false);
    if (error) {
      console.error("No se pudieron guardar los precios.", error);
      return fail("No se pudieron guardar los precios. Inténtalo otra vez.");
    }
    setMessage({ text: product.web_wanted && !product.needs_data ? "Precios guardados. Este producto sale en la página web. Si cambió el precio, se les avisará a los clientes que lo tienen pedido." : "Precios guardados. Este producto no sale en la página web.", failed: false });
    onSaved({
      ...product,
      retail_price: retailPrice,
      inventory_wholesale_tiers: tiers.map((tier, index) => ({ min_quantity: tier.from, price: values[index] })),
    });
  }

  function priceInput(place: number, label: string, range: string, value: string, change: (value: string) => void) {
    return (
      <label key={label}>{label}<small>{range}</small>
        <input required type="number" inputMode="decimal" min="0.01" step="0.01" placeholder="0.00" aria-label={`${label} de ${product.name}`} value={value} aria-invalid={wrong.some((item) => item.place === place)} onFocus={() => setTyping(place)} onBlur={() => setTyping(-1)} onChange={(event) => { change(event.target.value); setMessage(null); }} />
      </label>
    );
  }

  return (
    <li>
      <form className="staff-prices" onSubmit={save} onKeyDown={nextPrice}>
        <div className="staff-price-name">
          <strong>{product.name}</strong>
          <small>{product.cost_price === null ? "Sin costo" : `Costo ${money(Number(product.cost_price))}`}</small>
          {product.retail_price === null && <span className="staff-pill">Sin precio</span>}
          {product.wholesale_offer_price != null && <Link className="staff-pill is-out" href="/admin/ofertas">Oferta al por mayor: {money(Number(product.wholesale_offer_price))}</Link>}
          {product.offer_price !== null && <Link className="staff-pill is-out" href="/admin/ofertas">Oferta al detalle: {money(Number(product.offer_price))}</Link>}
        </div>
        {priceInput(0, "Al detalle", "Venta normal", retail, setRetail)}
        {tiers.map((tier, index) => priceInput(index + 1, tier.label, tier.range, prices[index], (value) => setPrices((current) => current.map((price, position) => position === index ? value : price))))}
        <button className="staff-button" type="submit" disabled={busy} aria-label={`Guardar precios de ${product.name}`}>{busy ? "…" : "Guardar"}</button>
      </form>
      {!message && (wrong.length > 0 || loses) && <p className="staff-price-error" role="alert">⚠️ {wrong.map(({ text }) => text).join(" ") || loses}</p>}
      {message && <p className={message.failed ? "staff-price-error" : undefined} role={message.failed ? "alert" : "status"}>{message.text}</p>}
    </li>
  );
}

export default function AdminPrices() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [products, setProducts] = useState<PricedProduct[] | null>(() => byName(recall<PricedProduct[]>(staff.id, catalogScreen)))
  /** Hasta que lleguen los precios de ahora, los recordados solo se miran. */
  const [fresh, setFresh] = useState(false);
  const [search, setSearch] = useState("");
  const [onlyMissing, setOnlyMissing] = useState(false);
  const [onlyWrong, setOnlyWrong] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [errorMessage, setErrorMessage] = useState("");
  // Al filtrar "sin precio", el que se acaba de guardar sigue a la vista.
  const [saved, setSaved] = useState<Set<string>>(new Set());
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    try {
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/inventory/products", {
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        cache: "no-store",
      });
      const result = await response.json() as { products?: PricedProduct[]; error?: string };
      if (!response.ok || !result.products) throw new Error(result.error ?? `HTTP ${response.status}`);
      setProducts(byName(result.products));
      setFresh(true);
      keep(staff.id, catalogScreen, result.products);
    } catch (error) {
      reportBackground("No se pudo cargar la lista de precios.", error);
      setErrorMessage("No se pudo cargar la lista de precios. Recarga la página.");
    }
  }, [staff.id, supabase]);

  // El enlace con ?errores abre solo los que hay que corregir.
  useEffect(() => { setOnlyWrong(new URLSearchParams(window.location.search).has("errores")); }, []);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) return <p>Solo la administración puede cambiar los precios.</p>;

  const query = plain(search.trim());
  const wrong = new Set((products ?? []).filter(savedProblem).map(({ id }) => id));
  const visible = (products ?? []).filter((product) => plain(product.name).includes(query) && (!onlyMissing || product.retail_price === null || saved.has(product.id)) && (!onlyWrong || wrong.has(product.id) || saved.has(product.id)));
  const missing = (products ?? []).filter((product) => product.retail_price === null).length;

  return (
    <>
      <div className="staff-heading"><div><h1>Lista de precios</h1><p className="staff-lead">{products ? `${products.length.toLocaleString("es-DO")} productos · ${missing.toLocaleString("es-DO")} sin precio` : "Cargando…"}</p></div></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <label className="staff-field">Buscar producto<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); }} /></label>
        <label className="staff-check"><input type="checkbox" checked={onlyMissing} onChange={(event) => { setOnlyMissing(event.target.checked); setSaved(new Set()); setLimit(pageSize); }} />Solo sin precio</label>
        <label className="staff-check"><input type="checkbox" checked={onlyWrong} onChange={(event) => { setOnlyWrong(event.target.checked); setSaved(new Set()); setLimit(pageSize); }} />Solo los que tienen error en los precios ({wrong.size})</label>
        <p>Los precios 1 a 4 son al por mayor: el precio de cada unidad según cuántas compre el cliente.</p>
        <p>Las ofertas, liquidaciones y combos se ponen en <Link href="/admin/ofertas">Ofertas</Link>.</p>
        <ul className="staff-price-list" inert={!fresh}>
          {visible.slice(0, limit).map((product) => (
            <PriceRow
              key={`${product.id}-${fresh}`}
              product={product}
              onSaved={(changed) => {
                setSaved((current) => new Set(current).add(changed.id));
                setProducts((current) => current?.map((item) => item.id === changed.id ? changed : item) ?? null);
              }}
            />
          ))}
        </ul>
        {products && visible.length === 0 && <p>{products.length === 0 ? "Todavía no hay productos registrados." : onlyWrong && !query ? "Ningún producto tiene error en los precios." : "No hay productos con esa búsqueda."}</p>}
        {visible.length > limit && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
      </section>
    </>
  );
}
