"use client";

import { useEffect, useState } from "react";
import ItemPhoto from "@/components/item-photo";
import PhotoLookup, { type PhotoMatches } from "@/components/photo-lookup";
import { reportBackground } from "@/lib/background-error";
import { askOrderNoticesSoon } from "@/lib/ask-notices";
import { productLimit } from "@/lib/limits";
import { orderErrorText } from "@/lib/order-errors";
import { customerName, itemName, money, type Order } from "@/lib/orders";
import { changeReasons, type ChangeReason } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Line = { variant_id: string; name: string; price: number | null; before: number; quantity: number; max: number; reason: ChangeReason | "" };
type Found = { id: string; color: string; design: string; size: string; stock: number; inventory_products: { id: string; name: string; retail_price: number } };
const errors: Record<string, string> = {
  PRODUCT_LIMIT: orderErrorText("PRODUCT_LIMIT")!,
  OUT_OF_STOCK: "Ya no quedan tantas unidades disponibles.",
  LAST_ITEM: "El pedido no puede quedar vacío. Si ya no va, anúlalo.",
  AGENCY_PAID: "Este pedido ya se pagó por transferencia. Lo que quiera agregar va en un pedido nuevo.",
  TRANSFER_IN_REVIEW: "Tiene una transferencia por revisar. Confírmala o recházala antes de cambiarlo.",
  WRONG_STATUS: "Ese pedido ya cambió de estado. Cierra y recarga la página.",
};

/** Hasta cuánto puede llegar: lo disponible, sin pasar del máximo por pedido. Lo que ya tenía de más se queda. */
const roomOf = (before: number, stock: number) => Math.max(before, Math.min(before + stock, productLimit));

/** Administración cambia los artículos de un pedido confirmado; al guardar, el cliente recibe su pre-factura nueva. */
export default function EditOrder({ order, onClose, onSaved }: { order: Order; onClose: () => void; onSaved: (notice: string, /** Se quitó algo: todavía se puede volver a poner. */ removed: boolean) => void }) {
  const [lines, setLines] = useState<Line[]>(() => order.customer_order_items.map((item) => ({ variant_id: item.variant_id, name: itemName(item), price: Number(item.unit_price), before: item.quantity, quantity: item.quantity, max: item.quantity, reason: "" })));
  const [search, setSearch] = useState("");
  const [scanned, setScanned] = useState<PhotoMatches | null>(null);
  const [lookupKey, setLookupKey] = useState(0);
  const [found, setFound] = useState<Found[]>([]);
  /** La búsqueda por foto que ya trajo sus artículos. */
  const [loadedFor, setLoadedFor] = useState<PhotoMatches | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  // Cuánto se puede subir cada artículo.
  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()?.from("inventory_variants").select("id, stock").in("id", order.customer_order_items.map((item) => item.variant_id)).then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar las existencias.", error);
      else if (active) setLines((current) => current.map((line) => ({ ...line, max: roomOf(line.before, data.find((variant) => variant.id === line.variant_id)?.stock ?? 0) })));
    });
    return () => { active = false; };
  }, [order]);

  useEffect(() => {
    const text = search.trim();
    if (scanned ? scanned.ids.length === 0 : text.length < 2) return setFound([]);
    let active = true;
    const timer = window.setTimeout(async () => {
      const supabase = getSupabaseBrowserClient();
      if (!supabase) return;
      const query = supabase.from("inventory_variants").select("id, color, design, size, stock, inventory_products!inner(id, name, retail_price)").gt("stock", 0).not("inventory_products.retail_price", "is", null).eq("inventory_products.needs_data", false).limit(scanned ? 60 : 12);
      const { data, error } = await (scanned ? query.in("product_id", scanned.ids) : /^\d{8,}$/.test(text) ? query.eq("barcode", text) : query.ilike("inventory_products.name", `%${text.replace(/[%_\\]/g, "\\$&")}%`)).returns<Found[]>();
      if (!active) return;
      if (error) {
        reportBackground("No se pudo buscar el artículo.", error);
        setErrorMessage("No se pudo buscar. Inténtalo otra vez.");
      } else if (scanned) {
        // El de la foto va primero y, dentro de él, su color o diseño.
        const place = (variant: Found) => scanned.ids.indexOf(variant.inventory_products.id) * 2 + Number(!(scanned.photo?.id === variant.inventory_products.id && (variant.color || variant.design) === scanned.photo.color));
        setLoadedFor(scanned);
        setFound([...data].sort((one, other) => place(one) - place(other)));
      } else setFound(data);
    }, scanned ? 0 : 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [scanned, search]);

  function set(id: string, change: Partial<Line>) {
    setLines((current) => current.map((line) => line.variant_id === id ? { ...line, ...change } : line).filter((line) => line.before > 0 || line.quantity > 0));
  }

  function add(variant: Found) {
    setSearch("");
    setScanned(null);
    setLookupKey((current) => current + 1);
    setLines((current) => current.some((line) => line.variant_id === variant.id)
      ? current.map((line) => line.variant_id === variant.id ? { ...line, quantity: Math.min(line.max, line.quantity + 1) } : line)
      : [...current, { variant_id: variant.id, name: itemName({ product_name: variant.inventory_products.name, option_name: [variant.color, variant.design, variant.size].filter(Boolean).join(" · ") }), price: null, before: 0, quantity: 1, max: roomOf(0, variant.stock), reason: "" }]);
  }

  const changes = lines.filter((line) => line.quantity !== line.before);
  const ready = changes.length > 0 && changes.every((line) => line.quantity > line.before || line.reason) && lines.some((line) => line.quantity > 0);

  async function save() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !ready) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("admin_edit_order", { p_order: order.id, p_changes: changes.map(({ variant_id, quantity, reason }) => ({ variant_id, quantity, ...(reason ? { reason } : {}) })) });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el pedido.", error);
      return setErrorMessage(errors[Object.keys(errors).find((code) => error.message.includes(code)) ?? ""] ?? "No se pudo guardar. Inténtalo otra vez.");
    }
    const result = data as { total: number; refund: number; repack: boolean };
    askOrderNoticesSoon();
    window.dispatchEvent(new Event("winkel-orders"));
    onSaved(`Pedido ${order.number} cambiado: ahora son ${money(Number(result.total))}.${Number(result.refund) > 0 ? ` Ya había pagado más: devuélvele ${money(Number(result.refund))} o ponlo como saldo a favor en Pagos y depósitos.` : ""}${result.repack ? " Volvió a Preparando para empacar lo que se agregó." : ""} El aviso le llega en 1 minuto.`, changes.some((line) => line.quantity < line.before));
  }

  return (
    <div className="staff-dialog">
      <div className="edit-order" role="dialog" aria-modal="true" aria-labelledby="edit-title">
        <h2 id="edit-title">Editar el pedido N.º {order.number}</h2>
        <p>{customerName(order)}</p>
        <ul className="staff-list">
          {lines.map((line) => (
            <li key={line.variant_id} className={line.quantity === 0 ? "is-gone" : undefined}>
              <span><ItemPhoto variantId={line.variant_id} name={line.name}><strong>{line.name}</strong></ItemPhoto><small>{line.price === null ? "Nuevo" : `${money(line.price)} · tenía ${line.before}`}</small>
                {line.quantity < line.before && <select required aria-label={`Por qué se retira ${line.name}`} value={line.reason} onChange={(event) => set(line.variant_id, { reason: event.target.value as ChangeReason })}><option value="" disabled>¿Por qué se retira?</option>{Object.entries(changeReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select>}
              </span>
              <label className="edit-quantity"><span className="visually-hidden">Cantidad de {line.name}</span><input type="number" inputMode="numeric" min={0} max={line.max} value={line.quantity} onChange={(event) => set(line.variant_id, { quantity: Math.max(0, Math.min(line.max, Math.trunc(Number(event.target.value)) || 0)), ...(Number(event.target.value) >= line.before ? { reason: "" } : {}) })} /></label>
              <button className="staff-button is-light" type="button" onClick={() => set(line.variant_id, { quantity: line.quantity === 0 ? line.before : 0 })}>{line.quantity === 0 ? "Dejar" : "Retirar"}</button>
            </li>
          ))}
        </ul>
        <label className="staff-field">Agregar un artículo<input type="search" placeholder="Nombre o código de barra" value={search} onChange={(event) => { setSearch(event.target.value); setScanned(null); }} /></label>
        <PhotoLookup key={lookupKey} sellable disabled={busy} onFound={(matches) => { setScanned(matches); setSearch(""); }} />
        {scanned && found.length > 0 && <p className="voucher-good" role="status">{scanned.exactIds.length > 0 ? "Es este artículo. Tócalo para agregarlo." : "No encontramos el mismo, pero estos se parecen."}</p>}
        {scanned?.ids.length === 0 && <p className="voucher-warning">No encontramos ese artículo ni uno parecido.</p>}
        {scanned && scanned.ids.length > 0 && loadedFor === scanned && found.length === 0 && <p className="voucher-warning">Ese artículo está agotado.</p>}
        {found.length > 0 && <ul className="route-found">{found.map((variant) => <li key={variant.id}><button type="button" onClick={() => add(variant)}>{scanned?.photo?.id === variant.inventory_products.id && (variant.color || variant.design) === scanned.photo.color && <span className="staff-pill is-route">El de la foto</span>} {itemName({ product_name: variant.inventory_products.name, option_name: [variant.color, variant.design, variant.size].filter(Boolean).join(" · ") })} · quedan {variant.stock}</button></li>)}</ul>}
        {search.trim().length >= 2 && found.length === 0 && <p>No hay artículos disponibles con ese nombre.</p>}
        <p>Lo «no disponible» o «dañado» no vuelve a las existencias. Si la falta es de la tienda, el cliente conserva su precio, su descuento y su envío.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy || !ready} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar y avisar al cliente"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </div>
    </div>
  );
}
