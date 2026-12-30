"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import BarcodeCamera from "@/components/barcode-camera";
import ClearProduct, { type ClearableProduct } from "@/components/clear-product";
import ItemPhoto from "@/components/item-photo";
import PhotoLookup, { type PhotoMatches } from "@/components/photo-lookup";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Variant = { id: string; color: string; design: string; size: string; stock: number; barcode: string | null };
type Item = Variant & { productId: string; name: string; option: string };
type Product = { id: string; name: string; inventory_variants: Variant[]; photos: { url: string }[] };
const optionOf = (variant: Variant) => [variant.color, variant.design, variant.size].filter(Boolean).join(" · ");
type Adjustment = { id: number; name: string; option_name: string; previous: number; stock: number; reason: string | null; user_name: string | null; created_at: string };

const reasons = ["Conteo físico", "Dañado", "Perdido o robado", "Se registró mal", "Uso de la tienda", "Otro"];
const pageSize = 30;
const missingStep = "Falta un paso: ejecuta en Supabase el archivo 20261229230000_stock_adjustments.sql.";
const problems: Record<string, string> = {
  STOCK_CHANGED: "Se vendió o llegó mercancía de este artículo mientras lo ajustabas. Ya ves la cantidad nueva: cuéntalo y hazlo otra vez.",
  PRODUCT_NOT_FOUND: "Ese artículo ya no existe.",
};
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

function AdjustRow({ item, onClear, onSaved }: { item: Item; onClear: () => void; onSaved: (stock: number | null) => Promise<void> }) {
  const [open, setOpen] = useState(false);
  const [stock, setStock] = useState("");
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ text: string; failed: boolean } | null>(null);
  const difference = /^\d+$/.test(stock) ? Number(stock) - item.stock : 0;
  const fullName = [item.name, item.option].filter(Boolean).join(" · ");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!/^\d{1,6}$/.test(stock) || Number(stock) > 100_000) return setMessage({ text: "Escribe cuántos hay, con un número entero. Si no hay, pon 0.", failed: true });
    if (difference === 0) return setMessage({ text: "Esa es la misma cantidad que ya tiene.", failed: true });
    const why = reason === "Otro" ? other.trim() : reason;
    if (why.length < 3) return setMessage({ text: "Elige el motivo del ajuste.", failed: true });
    setBusy(true);
    setMessage(null);
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_adjust_stock", { p_variant: item.id, p_was: item.stock, p_stock: Number(stock), p_reason: why });
    setBusy(false);
    if (error) {
      console.error("No se pudo ajustar el inventario.", error);
      setMessage({ text: error.code === "PGRST202" ? missingStep : problems[error.message] ?? "No se pudo guardar el ajuste. Inténtalo otra vez.", failed: true });
      if (error.message in problems) await onSaved(null);
      return;
    }
    setMessage({ text: `✓ Ajustado: de ${item.stock} a ${Number(stock)}.`, failed: false });
    setOpen(false);
    setStock("");
    setReason("");
    setOther("");
    await onSaved(Number(stock));
  }

  return (
    <li className="adjust-row">
      <div>
        <span><ItemPhoto variantId={item.id} name={fullName}>{item.name}</ItemPhoto><small>{[item.option, item.barcode].filter(Boolean).join(" · ")}</small></span>
        <span className={`staff-pill${item.stock === 0 ? " is-out" : ""}`}>{item.stock === 1 ? "1 unidad" : `${item.stock} unidades`}</span>
        <button className="staff-button is-light" type="button" aria-expanded={open} onClick={() => { setOpen(!open); setMessage(null); }}>{open ? "Cerrar" : "Ajustar"}</button>
        <button className="staff-button is-light adjust-clear" type="button" aria-label={`Sacar toda la existencia de ${item.name}`} onClick={onClear}>Sacar todo</button>
      </div>
      {open && (
        <form noValidate onSubmit={(event) => void save(event)}>
          <label className="staff-field">¿Cuántos hay de verdad?<input autoFocus type="number" inputMode="numeric" min={0} step={1} aria-label={`Cantidad real de ${fullName}`} value={stock} onChange={(event) => { setStock(event.target.value); setMessage(null); }} /></label>
          {difference !== 0 && <p className={difference > 0 ? "adjust-more" : "adjust-less"} role="status">{difference > 0 ? `Se agregan ${difference}` : `Se quitan ${-difference}`}</p>}
          <div className="option-choices" role="group" aria-label="Motivo del ajuste">{reasons.map((name) => <button key={name} type="button" aria-pressed={reason === name} onClick={() => { setReason(name); setMessage(null); }}>{name}</button>)}</div>
          {reason === "Otro" && <label className="staff-field">¿Cuál es el motivo?<input maxLength={200} value={other} onChange={(event) => setOther(event.target.value)} /></label>}
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar ajuste"}</button>
        </form>
      )}
      {message && <p className={message.failed ? "staff-price-error" : undefined} role={message.failed ? "alert" : "status"}>{message.text}</p>}
    </li>
  );
}

/** Corregir la cantidad de cada artículo cuando no es la que hay en la tienda, y ver quién ajustó qué. */
export default function AdminAdjustments() {
  const isAdmin = useStaff().role === "admin";
  const [products, setProducts] = useState<Product[]>([]);
  const [items, setItems] = useState<Item[] | null>(null);
  /** El producto que se va a sacar entero. */
  const [clearing, setClearing] = useState<{ id: string; scanned?: string } | null>(null);
  const [scanned, setScanned] = useState<PhotoMatches | null>(null);
  const [lookupKey, setLookupKey] = useState(0);
  const [past, setPast] = useState<Adjustment[] | null>(null);
  const [search, setSearch] = useState("");
  const [limit, setLimit] = useState(pageSize);
  const [camera, setCamera] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const loadItems = useCallback(async () => {
    try {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/inventory/products", { headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, cache: "no-store" });
      const result = await response.json() as { products?: Product[]; error?: string };
      if (!response.ok || !result.products) throw new Error(result.error ?? `HTTP ${response.status}`);
      setProducts(result.products);
      setItems(result.products.flatMap(({ id: productId, name, inventory_variants: variants }) => variants.map((variant) => ({ ...variant, productId, name, option: optionOf(variant) })))
        .sort((first, second) => first.name.localeCompare(second.name, "es", { numeric: true }) || first.option.localeCompare(second.option, "es", { numeric: true })));
    } catch (error) {
      console.error("No se pudo cargar el inventario.", error);
      setErrorMessage("No se pudo cargar el inventario. Recarga la página.");
    }
  }, []);
  const loadPast = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_stock_adjustments");
    if (error) {
      console.error("No se pudieron cargar los ajustes.", error);
      return setErrorMessage(error.code === "PGRST202" ? missingStep : "No se pudieron cargar los ajustes hechos. Recarga la página.");
    }
    setPast(data as Adjustment[]);
  }, []);
  useEffect(() => { if (isAdmin) { void loadItems(); void loadPast(); } }, [isAdmin, loadItems, loadPast]);
  if (!isAdmin) return <p>Solo la administración puede ajustar el inventario.</p>;

  const words = plain(search.trim()).split(/\s+/);
  const visible = (items ?? []).filter((item) => item.barcode === search.trim() || words.every((word) => plain(`${item.name} ${item.option}`).includes(word)));
  const chosen = products.find(({ id }) => id === clearing?.id);
  const clearable: ClearableProduct | undefined = chosen && { id: chosen.id, name: chosen.name, photo: chosen.photos[0]?.url ?? null, variants: chosen.inventory_variants.map((variant) => ({ id: variant.id, color: variant.color, design: variant.design, size: variant.size, option: optionOf(variant), stock: variant.stock })) };
  // Los de la foto, del más al menos parecido.
  const matches = (scanned?.ids ?? []).flatMap((id) => products.find((product) => product.id === id) ?? []).slice(0, 8);
  function startClearing(id: string) {
    setClearing({ id, scanned: scanned?.photo?.id === id ? scanned.photo.color : undefined });
    setScanned(null);
    setLookupKey((current) => current + 1);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }
  const find = (text: string) => { setSearch(text); setLimit(pageSize); };

  return (
    <>
      <div className="staff-heading"><div><h1>Ajustes de inventario</h1><p className="staff-lead">Corrige la cantidad cuando no es la que hay en la tienda.</p></div></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {clearable ? <ClearProduct key={clearable.id} product={clearable} scanned={clearing?.scanned} reasons={reasons} onClose={() => setClearing(null)} onChanged={() => { void loadItems(); void loadPast(); }} /> : (
        <section className="staff-card">
          <h2>Sacar toda la existencia de un producto</h2>
          <p>Sube o toma su foto para encontrarlo, o búscalo abajo por su nombre y pulsa «Sacar todo». Si tiene varios colores, diseños o tallas, puedes sacar solo una parte. Siempre te pregunta antes de sacarlo.</p>
          <PhotoLookup key={lookupKey} disabled={!items} onFound={setScanned} />
          {scanned && matches.length === 0 && <p className="voucher-warning" role="status">No encontramos ese producto ni uno parecido.</p>}
          {scanned && matches.length > 0 && <p className="voucher-good" role="status">{matches.some(({ id }) => scanned.exactIds.includes(id)) ? "Es este producto. Compruébalo antes de seguir." : "No encontramos el mismo, pero estos se parecen."}</p>}
          <ul className="clear-matches">
            {matches.map((product) => <li key={product.id} className={scanned?.exactIds.includes(product.id) ? "is-exact" : undefined}>
              {product.photos[0] && <Image src={product.photos[0].url} alt="" width={160} height={160} />}
              <strong>{product.name}</strong>
              <small>{product.inventory_variants.reduce((sum, variant) => sum + variant.stock, 0)} disponibles</small>
              <button className="staff-button" type="button" onClick={() => startClearing(product.id)}>Sacar todo</button>
            </li>)}
          </ul>
        </section>
      )}
      <section className="staff-card">
        <label className="staff-field">Buscar por nombre o código de barras<input type="search" value={search} onChange={(event) => find(event.target.value)} /></label>
        {camera
          ? <BarcodeCamera hint="Apunta al código de barras del artículo" result={null} onCode={(code) => { find(code); setCamera(false); }} onClose={() => setCamera(false)} />
          : <button className="staff-button is-light" type="button" onClick={() => setCamera(true)}>Leer con la cámara</button>}
        <p><small>Es la cantidad disponible para vender: no cuentes lo que ya está apartado o en un pedido.</small></p>
        {!items && !errorMessage && <p>Cargando…</p>}
        <ul className="staff-list">
          {visible.slice(0, limit).map((item) => <AdjustRow key={item.id} item={item} onClear={() => startClearing(item.productId)} onSaved={async (stock) => { if (stock === null) return loadItems(); setItems((current) => current?.map((other) => other.id === item.id ? { ...other, stock } : other) ?? null); await loadPast(); }} />)}
        </ul>
        {items && visible.length === 0 && <p>{items.length === 0 ? "Todavía no hay productos registrados." : "Ningún artículo coincide con la búsqueda."}</p>}
        {visible.length > limit && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
      </section>
      <section className="staff-card">
        <h2>Ajustes hechos</h2>
        {past?.length === 0 && <p>Todavía no hay ajustes.</p>}
        <ul className="staff-list">
          {past?.map((one) => <li key={one.id}><span><strong>{one.name}</strong> · {one.option_name}<small>{one.reason ?? "Corregido desde Productos"} · {one.user_name ?? "Sin nombre"} · {shortDate(one.created_at)}</small></span><span className={`staff-pill${one.stock > one.previous ? " is-done" : " is-out"}`}>{one.previous} → {one.stock}</span></li>)}
        </ul>
      </section>
    </>
  );
}
