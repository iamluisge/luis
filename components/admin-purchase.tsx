"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import SearchPicker from "@/components/search-picker";
import { catalogScreen, keep, recall } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Variant = { id: string; color: string; design: string; size: string; stock: number };
type StockProduct = { id: string; name: string; needs_data: boolean; cost_price: number | null; supplier_id: string | null; supplier: string | null; inventory_variants: Variant[] };
type Line = { product: StockProduct; cost: string; before: number | null; quantities: Record<string, string> };

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const money = (amount: number) => new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP" }).format(amount);
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());
const variantName = (variant: Variant) => [variant.color, variant.design, variant.size].filter(Boolean).join(" · ") || "Cantidad";
const unitsOf = (line: Line) => line.product.inventory_variants.reduce((total, variant) => total + (Number(line.quantities[variant.id]) || 0), 0);

/** Lo que costará cada unidad después de la compra; la base de datos hace la misma cuenta. */
function averageOf(line: Line) {
  const units = unitsOf(line);
  const cost = Number(line.cost);
  if (line.before === null || units === 0 || !(cost > 0)) return null;
  const old = Number(line.product.cost_price ?? cost);
  return { old, cost: Math.round((line.before * old + units * cost) / (line.before + units) * 100) / 100 };
}

export default function AdminPurchase() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [products, setProducts] = useState<StockProduct[] | null>(() => recall<StockProduct[]>(staff.id, catalogScreen) ?? null);
  const [suppliers, setSuppliers] = useState(() => recall<{ id: string; name: string }[]>(staff.id, "suplidores") ?? []);
  const [supplierId, setSupplierId] = useState("");
  const [invoice, setInvoice] = useState("");
  const [date, setDate] = useState(today);
  const [search, setSearch] = useState("");
  const [browsing, setBrowsing] = useState(false);
  const [lines, setLines] = useState<Line[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [belowCost, setBelowCost] = useState<string[]>([]);
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    try {
      const { data: session } = await supabase.auth.getSession();
      const [response, supplierRows] = await Promise.all([
        fetch("/api/inventory/products", { headers: { Authorization: `Bearer ${session.session?.access_token ?? ""}` }, cache: "no-store" }),
        supabase.from("suppliers").select("id, name").eq("is_active", true).order("name"),
      ]);
      const result = await response.json() as { products?: StockProduct[]; error?: string };
      if (!response.ok || !result.products || supplierRows.error) throw supplierRows.error ?? new Error(result.error);
      setProducts(result.products);
      setSuppliers(supplierRows.data);
      keep(staff.id, catalogScreen, result.products);
      keep(staff.id, "suplidores", supplierRows.data);
    } catch (error) {
      console.error("No se pudieron cargar los datos para registrar la compra.", error);
      setErrorMessage("No se pudieron cargar los productos y suplidores. Recarga la página.");
    }
  }, [staff.id, supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);

  if (!isAdmin) return <p>Solo la administración puede registrar compras.</p>;

  const query = plain(search.trim());
  const found = (products ?? []).filter((product) => plain(product.name).includes(query) && !lines.some((line) => line.product.id === product.id));
  // Cada compra es de un solo suplidor: solo salen los productos del elegido.
  const matches = found.filter((product) => product.supplier_id === supplierId);
  const others = query && matches.length === 0 ? found.filter((product) => product.supplier_id !== supplierId).slice(0, 5) : [];
  const strange = lines.filter((line) => supplierId && line.product.supplier_id !== supplierId);
  const units = lines.reduce((total, line) => total + unitsOf(line), 0);
  const total = lines.reduce((sum, line) => sum + unitsOf(line) * (Number(line.cost) || 0), 0);

  function addProduct(product: StockProduct) {
    setLines((current) => [...current, { product, before: null, cost: product.cost_price === null ? "" : String(Number(product.cost_price)), quantities: {} }]);
    setSearch("");
    setBrowsing(false);
    setNotice("");
    setErrorMessage("");
    // Cuenta también las unidades apartadas, que no salen en las existencias.
    void supabase?.rpc("units_to_average", { p_product: product.id }).then(({ data, error }) => {
      if (error) return console.error("No se pudo calcular el costo promedio.", error);
      changeLine(product.id, (line) => ({ ...line, before: Number(data) }));
    });
  }

  const changeLine = (id: string, change: (line: Line) => Line) =>
    setLines((current) => current.map((line) => line.product.id === id ? change(line) : line));

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setNotice("");
    setBelowCost([]);
    if (lines.length === 0) return setErrorMessage("Busca y agrega al menos un producto.");
    if (strange.length > 0) return setErrorMessage(`${strange.map((line) => line.product.name).join(", ")} no es de ese suplidor. Quítalo, o cambia el suplidor.`);
    const empty = lines.find((line) => unitsOf(line) === 0);
    if (empty) return setErrorMessage(`Escribe la cantidad comprada de ${empty.product.name}, o quítalo.`);
    setErrorMessage("");
    setBusy(true);
    const { data, error } = await supabase.rpc("admin_register_purchase", {
      p_supplier: supplierId,
      p_invoice: invoice,
      p_date: date,
      p_items: lines.flatMap((line) => line.product.inventory_variants.flatMap((variant) => {
        const quantity = Number(line.quantities[variant.id]) || 0;
        return quantity > 0 ? [{ variantId: variant.id, quantity, unitCost: Number(line.cost) }] : [];
      })),
    });
    setBusy(false);
    if (error) {
      console.error("No se pudo registrar la compra.", error);
      return setErrorMessage("No se pudo registrar la compra. Revisa los datos e inténtalo otra vez.");
    }
    setNotice(`Compra registrada: ${units.toLocaleString("es-DO")} unidades por ${money(total)}. Las existencias ya subieron.`);
    setBelowCost(data as string[]);
    setLines([]);
    setInvoice("");
    setSupplierId("");
    window.scrollTo({ top: 0, behavior: "smooth" });
    // Escribe a los clientes que esperaban estos productos. Sin correo configurado no hace nada.
    void supabase.auth.getSession().then(({ data: { session } }) => fetch("/api/cron/avisos", { headers: { Authorization: `Bearer ${session?.access_token ?? ""}` } }))
      .catch((cause) => console.error("No se pudieron enviar los avisos de disponibilidad.", cause));
    await load();
  }

  return (
    <>
      <h1>Registrar compra</h1>
      <p className="staff-lead">Aquí se ponen las cantidades. Al guardar, suben las existencias y se ajusta solo el costo promedio de cada producto.</p>
      {notice && <p className="staff-card" role="status">{notice} <Link href="/admin/compras/historial">Ver historial</Link></p>}
      {belowCost.length > 0 && <p className="staff-card staff-error" role="alert">Con el costo nuevo, estos productos tienen algún precio por debajo del costo: {belowCost.join(", ")}. Corrígelos en <Link href="/admin/precios">Lista de precios</Link>.</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      <form data-trabajo className="staff-card purchase-form" onSubmit={save}>
        <div className="staff-form">
          <SearchPicker name="Suplidor" label="Suplidor" options={suppliers} placeholder="Escribe para buscar el suplidor" empty="No hay ningún suplidor con ese nombre." value={supplierId} onChange={setSupplierId} />
          <label>Fecha de la compra<input required type="date" max={today()} value={date} onChange={(event) => setDate(event.target.value)} /></label>
          <label>Número de factura (opcional)<input maxLength={40} value={invoice} onChange={(event) => setInvoice(event.target.value)} /></label>
        </div>

        <div className="purchase-search" onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setBrowsing(false); }}>
          <label className="staff-field">Agregar producto
            <input type="search" autoComplete="off" disabled={!supplierId} placeholder={!products ? "Cargando…" : supplierId ? "Toca para ver sus productos" : "Primero elige el suplidor"} value={search} onFocus={() => setBrowsing(true)} onClick={() => setBrowsing(true)} onChange={(event) => { setSearch(event.target.value); setBrowsing(true); }} onKeyDown={(event) => { if (event.key === "Enter") event.preventDefault(); if (event.key === "Escape") setBrowsing(false); }} />
          </label>
          {browsing && supplierId && products && (
            // Tocar la lista no le quita el cursor al buscador.
            <ul className="color-menu" onMouseDown={(event) => event.preventDefault()}>
              {matches.map((product) => (
                <li key={product.id}>
                  {product.name}
                  {product.needs_data
                    ? <small>Por completar: hazlo en <Link href="/admin/productos">Productos</Link></small>
                    : <button className="staff-button is-light" type="button" aria-label={`Agregar ${product.name}`} onClick={() => addProduct(product)}>Agregar</button>}
                </li>
              ))}
              {matches.length === 0 && <li>{query ? "Este suplidor no tiene productos con ese nombre." : "Este suplidor no tiene más productos."}</li>}
              {others.map((product) => (
                <li key={product.id}>
                  {product.name}
                  <small>{product.supplier ? `Es de ${product.supplier}` : <>Sin suplidor: pónselo en <Link href="/admin/productos">Productos</Link></>}</small>
                </li>
              ))}
            </ul>
          )}
        </div>

        {strange.length > 0 && <p className="staff-error" role="alert">{strange.map((line) => line.product.name).join(", ")} no es de ese suplidor. Quítalo, o cambia el suplidor.</p>}
        {lines.map((line) => {
          const average = averageOf(line);
          return (
          <section className="purchase-item" key={line.product.id} aria-label={line.product.name}>
            <header><strong>{line.product.name}</strong><button type="button" aria-label={`Quitar ${line.product.name}`} onClick={() => setLines((current) => current.filter((item) => item.product.id !== line.product.id))}>Quitar</button></header>
            <div className="purchase-quantities">
              <label className="is-cost">Costo por unidad en esta compra (DOP)
                <input required type="number" inputMode="decimal" min="0.01" step="0.01" value={line.cost} onChange={(event) => changeLine(line.product.id, (current) => ({ ...current, cost: event.target.value }))} />
              </label>
              {line.product.inventory_variants.map((variant) => (
                <label key={variant.id}>{variantName(variant)}<small>Hay {variant.stock}</small>
                  <input
                    type="number"
                    inputMode="numeric"
                    min="0"
                    max="100000"
                    step="1"
                    placeholder="0"
                    aria-label={`Cantidad comprada de ${line.product.name} ${variantName(variant)}`}
                    value={line.quantities[variant.id] ?? ""}
                    onChange={(event) => changeLine(line.product.id, (current) => ({ ...current, quantities: { ...current.quantities, [variant.id]: event.target.value } }))}
                  />
                </label>
              ))}
            </div>
            {average && line.before !== null && (line.before === 0
              ? <p className="purchase-average">No quedaban unidades: el costo pasa a ser <strong>{money(average.cost)}</strong>.</p>
              : <p className="purchase-average">Tenías {line.before.toLocaleString("es-DO")} a {money(average.old)} y compras {unitsOf(line).toLocaleString("es-DO")} a {money(Number(line.cost))}. Costo promedio nuevo: <strong>{money(average.cost)}</strong> por unidad.</p>)}
          </section>
          );
        })}

        <div className="purchase-total">
          <span>{units.toLocaleString("es-DO")} unidades · <strong>Total {money(total)}</strong></span>
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar compra"}</button>
        </div>
      </form>
    </>
  );
}
