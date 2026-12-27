"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useRef, useState, type FormEvent } from "react";
import { CustomerReturns } from "@/components/admin-returns";
import { useStaff } from "@/components/admin-shell";
import CartBenefits from "@/components/cart-benefits";
import CodeCancelled from "@/components/code-cancelled";
import ItemPhoto from "@/components/item-photo";
import DeliveryFields, { checkoutData, deliveryData, emptyDelivery } from "@/components/delivery-fields";
import OrderDeposits from "@/components/order-deposits";
import PhotoLookup, { type PhotoMatches } from "@/components/photo-lookup";
import ProductHolders, { heldStatuses, holderColumns, stateOfHolder, type Holder } from "@/components/product-holders";
import RemoveButton from "@/components/remove-button";
import { askOrderNotices } from "@/lib/ask-notices";
import { longDay } from "@/lib/calendar";
import { orderCharges, promotionPercent, rateFor, useDeliveryRates } from "@/lib/charges";
import { formatPhone } from "@/lib/dominican-republic";
import { translate } from "@/lib/i18n";
import { productLimit } from "@/lib/limits";
import { masterCodeErrors, masterCodeMissing, type MasterCodeResult } from "@/lib/master-code";
import { offerColumns, offerNames, offerOf, type OfferKind } from "@/lib/offers";
import { itemName, money, reservedUntil } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ServerCart } from "@/lib/use-cart";
import { tierFor, wholesaleMinimum } from "@/lib/use-customer-prices";

type Customer = { id: string; code: string; first_name: string; last_name: string | null; phone: string | null; province: string | null; municipality: string | null; sector: string | null; address: string | null; needs_data: boolean; is_active: boolean; permanently_cancelled: boolean; price_type: "wholesale" | "retail" | null };
type Variant = { id: string; color: string; design: string; size: string; stock: number };
type Photo = { product_id: string; color: string; storage_path: string; sort_order: number };
type Product = { id: string; name: string; retail_price: number; offer_price: number | null; offer_kind: OfferKind; offer_starts_at: string | null; offer_ends_at: string | null; inventory_variants: Variant[]; inventory_variant_images: Photo[] };

const errors: Record<string, string> = {
  PRODUCT_LIMIT: `El máximo es de ${productLimit} unidades de un mismo producto por pedido, sumando colores y tallas.`,
  OUT_OF_STOCK: "No quedan tantas unidades de ese artículo.",
  PRODUCT_NOT_AVAILABLE: "Ese producto no tiene precio o está por completar.",
  CUSTOMER_CODE_CANCELLED: "El código de este cliente está cancelado. No se le puede vender.",
  CUSTOMER_DATA_INCOMPLETE: "Completa los datos del cliente antes de hacerle un apartado o pedido.",
  PRICE_CHANGED: "Un precio cambió. Revisa el total y confirma otra vez.",
  INVALID_TRANSFER: "La parte por transferencia debe ser menor que el total.",
  INVALID_CHARGE: "El descuento debe ser menor que el subtotal, y el envío no puede ser negativo.",
  BELOW_DEPOSIT: "El pedido no puede quedar por debajo de lo que el cliente ya abonó.",
  CART_EXPIRED: "Este apartado venció y sus unidades volvieron a las existencias.",
};
const productColumns = `id, name, retail_price, ${offerColumns}, inventory_variants(id, color, design, size, stock), inventory_variant_images(product_id, color, storage_path, sort_order)`;
const optionOf = (variant: Variant) => [variant.color, variant.design, variant.size].filter(Boolean).join(" · ");
const priceTypes = { wholesale: "Mayorista", retail: "Detalle", none: "Por definir" };
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
const like = (text: string) => `%${text.replace(/[\\%_]/g, "\\$&")}%`;
const customerColumns = "id, code, first_name, last_name, phone, province, municipality, sector, address, needs_data, is_active, permanently_cancelled, price_type";
const nameOf = (customer: Customer) => [customer.first_name, customer.last_name].filter(Boolean).join(" ");
const spanish = (text: string, values?: Record<string, string | number>) => translate("es", text, values);

/** Miniatura de un artículo: la foto de su color o, si no tiene, la primera del producto. */
function Thumb({ photos, option }: { photos: Photo[]; option?: { color: string; design: string } }) {
  const sorted = [...photos].sort((first, second) => first.sort_order - second.sort_order);
  const photo = sorted.find((item) => item.color === (option?.color || option?.design)) ?? sorted[0];
  const url = photo && getSupabaseBrowserClient()?.storage.from("product-images").getPublicUrl(photo.storage_path).data.publicUrl;
  return <span className="order-thumb">{url ? <Image src={url} alt="" width={56} height={56} /> : <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m12 3 8 4v10l-8 4-8-4V7ZM4 7l8 4 8-4M12 11v10" /></svg>}</span>;
}

function Stepper({ name, value, min = 1, max, disabled, onChange }: { name: string; value: number; min?: number; max: number; disabled: boolean; onChange: (value: number) => void }) {
  return (
    <span className="order-stepper">
      <button type="button" disabled={disabled || value <= min} aria-label={`Quitar uno de ${name}`} onClick={() => onChange(value - 1)}>−</button>
      <input key={value} type="number" inputMode="numeric" min={min} max={max} disabled={disabled} aria-label={`Cantidad de ${name}`} defaultValue={value}
        onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); event.currentTarget.blur(); } }}
        onBlur={(event) => {
          const next = Number(event.target.value);
          if (Number.isInteger(next) && next >= min && next <= max && next !== value) onChange(next);
          else event.target.value = String(value);
        }} />
      <button type="button" disabled={disabled || value >= max} aria-label={`Agregar uno de ${name}`} onClick={() => onChange(value + 1)}>+</button>
    </span>
  );
}

export default function AdminNewOrder() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [customerSearch, setCustomerSearch] = useState("");
  const [customers, setCustomers] = useState<Customer[]>([]);
  const [blocked, setBlocked] = useState<Customer | null>(null);
  const [customer, setCustomer] = useState<Customer | null>(null);
  const [cart, setCart] = useState<ServerCart | null>(null);
  const [search, setSearch] = useState("");
  const [scanned, setScanned] = useState<PhotoMatches | null>(null);
  /** Al cambiar, el buscador por foto queda vacío. */
  const [lookupKey, setLookupKey] = useState(0);
  const [products, setProducts] = useState<Product[]>([]);
  const [loadedFor, setLoadedFor] = useState<PhotoMatches | null>(null);
  const [chosen, setChosen] = useState<{ product: Product; quantities: Record<string, number> } | null>(null);
  const [holders, setHolders] = useState<Holder[] | null>(null);
  const [seeing, setSeeing] = useState<string | null>(null);
  const [wholesalePrices, setWholesalePrices] = useState<Record<string, number[]>>({});
  const [photos, setPhotos] = useState<Photo[]>([]);
  const [status, setStatus] = useState<"reserved" | "confirmed">("reserved");
  const [editingCharges, setEditingCharges] = useState<{ shipping: string; discount: string } | null>(null);
  /** La vendedora, con el código máster. */
  const [editingShipping, setEditingShipping] = useState<{ amount: string; code: string; error: string } | null>(null);
  const [reserved, setReserved] = useState<Set<string>>(new Set());
  const [hot, setHot] = useState<Set<string>>(new Set());
  const [emptying, setEmptying] = useState<string | null>(null);
  const [asked, setAsked] = useState<Set<string>>(new Set());
  const [delivery, setDelivery] = useState(emptyDelivery);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const searchRef = useRef<HTMLInputElement>(null);
  const canUse = staff.role === "admin" || staff.role === "seller";

  useEffect(() => {
    const text = plain(customerSearch);
    if (!supabase || customer || text.length < 2) return setCustomers([]);
    let active = true;
    const timer = window.setTimeout(async () => {
      const query = /^[\d\s()+.-]+$/.test(text) ? text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") : text;
      const { data, error } = await supabase.from("customers")
        .select(customerColumns)
        .ilike("search_text", like(query)).order("first_name").limit(12).returns<Customer[]>();
      if (!active) return;
      if (error) console.error("No se pudieron buscar los clientes.", error);
      setErrorMessage(error ? "No se pudieron buscar los clientes. Inténtalo otra vez." : "");
      setCustomers(data ?? []);
    }, 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [customer, customerSearch, supabase]);

  const cartVersion = cart?.units ?? 0;
  useEffect(() => {
    const text = search.trim();
    if (!supabase || (!customer && !scanned) || (scanned ? scanned.ids.length === 0 : text.length < 2)) {
      setLoadedFor(scanned);
      return setProducts([]);
    }
    let active = true;
    const timer = window.setTimeout(async () => {
      const sellable = supabase.from("inventory_products").select(productColumns).eq("needs_data", false).not("retail_price", "is", null);
      const { data, error } = await (scanned ? sellable.in("id", scanned.ids) : sellable.ilike("name", like(text))).order("name").limit(12).returns<Product[]>();
      if (!active) return;
      if (error) console.error("No se pudieron buscar los productos.", error);
      const { data: marks, error: marksError } = await supabase.rpc("product_marks");
      if (marksError) console.error("No se pudo saber qué está reservado.", marksError);
      if (!active) return;
      setReserved(new Set((marks as { reserved: string[] } | null)?.reserved));
      setHot(new Set((marks as { hot: string[] } | null)?.hot));
      setProducts(scanned ? scanned.ids.flatMap((id) => data?.find((product) => product.id === id) ?? []) : data ?? []);
      setLoadedFor(scanned);
    }, scanned ? 0 : 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [cartVersion, customer, scanned, search, supabase]);

  const productIds = [...new Set(cart?.items.map((item) => item.product_id))].sort().join(",");
  useEffect(() => {
    if (!supabase || !productIds) return;
    let active = true;
    void supabase.from("inventory_variant_images").select("product_id, color, storage_path, sort_order").in("product_id", productIds.split(",")).returns<Photo[]>().then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar las fotos.", error);
      else if (active) setPhotos(data);
    });
    return () => { active = false; };
  }, [productIds, supabase]);

  const rates = useDeliveryRates(canUse);

  // Desde Pedidos se abre el apartado de un cliente con ?cliente=.
  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("cliente");
    if (!supabase || !canUse || !asked) return;
    window.history.replaceState(null, "", window.location.pathname);
    void supabase.from("customers").select(customerColumns).eq("id", asked).maybeSingle<Customer>().then(({ data, error }) => {
      if (data) return chooseRef.current(data);
      if (error) console.error("No se pudo abrir el apartado.", error);
      setErrorMessage("No se pudo abrir el apartado. Busca al cliente aquí abajo.");
    });
  }, [canUse, supabase]);

  // Desde Buscar por foto llega el producto con ?producto=.
  useEffect(() => {
    const wanted = new URLSearchParams(window.location.search).get("producto");
    if (!supabase || !canUse || !wanted) return;
    window.history.replaceState(null, "", window.location.pathname);
    void supabase.from("inventory_products").select(productColumns).eq("id", wanted).eq("needs_data", false).not("retail_price", "is", null).maybeSingle<Product>().then(({ data, error }) => {
      if (data) return pickRef.current(data);
      if (error) console.error("No se pudo abrir el producto.", error);
      setErrorMessage("Ese producto todavía no se puede vender.");
    });
  }, [canUse, supabase]);

  const pickRef = useRef(pick);
  pickRef.current = pick;
  const chooseRef = useRef(choose);
  chooseRef.current = choose;
  if (!canUse) return <p>Tu puesto no tiene acceso a los pedidos.</p>;

  function showError(error: { message: string }) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo cambiar el pedido.", error);
    setErrorMessage(known ? errors[known] : "No se pudo guardar. Inténtalo otra vez.");
  }

  async function choose(client: Customer) {
    if (!supabase) return;
    if (!client.is_active) return setBlocked(client);
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const [{ data, error }, { data: prices, error: pricesError }] = await Promise.all([
      supabase.rpc("get_cart", { p_customer: client.id }),
      supabase.rpc("customer_prices", { p_units: wholesaleMinimum, p_customer: client.id }),
    ]);
    setBusy(false);
    if (error || pricesError) return showError((error ?? pricesError)!);
    const current = data as ServerCart | null;
    setCustomer(client);
    setCart(current);
    setWholesalePrices((prices as { prices: Record<string, number[]> }).prices);
    setDelivery({
      ...emptyDelivery,
      note: current?.note ?? "",
      ...(current?.delivery && { other: true, address: current.delivery, duration: "temporary" as const }),
    });
    setCustomerSearch("");
  }

  function reset() {
    setCustomer(null);
    setCart(null);
    setSearch("");
    setScanned(null);
    setChosen(null);
    setStatus("reserved");
    setEditingCharges(null);
    setEditingShipping(null);
    setDelivery(emptyDelivery);
    setErrorMessage("");
  }

  async function setItem(variantId: string, quantity: number) {
    if (!supabase || !customer) return false;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("set_cart_item", { p_variant: variantId, p_quantity: quantity, p_customer: customer.id });
    setBusy(false);
    if (error) {
      showError(error);
      return false;
    }
    setCart((data as { cart: ServerCart | null }).cart);
    window.dispatchEvent(new Event("winkel-orders"));
    return true;
  }

  // El máximo es por producto; administración puede pasarlo.
  const roomFor = (productId: string) => staff.role === "admin" ? Infinity : Math.max(0, productLimit - (cart?.items.reduce((sum, item) => sum + (item.product_id === productId ? item.quantity : 0), 0) ?? 0));
  const inCart = (variantId: string) => cart?.items.find((item) => item.variant_id === variantId)?.quantity ?? 0;
  const add = (variantId: string, quantity = 1) => setItem(variantId, inCart(variantId) + quantity);

  async function pick(product: Product) {
    if (!supabase) return;
    setHolders(null);
    // Con una sola opción, lo normal es querer una unidad.
    const [only, ...others] = product.inventory_variants;
    // Si la foto dice cuál es, ese color o diseño queda elegido.
    const same = scanned?.photo?.id === product.id ? product.inventory_variants.filter((variant) => (variant.color || variant.design) === scanned.photo?.color) : [];
    const ready = others.length === 0 ? only : same.length === 1 ? same[0] : undefined;
    setChosen({ product, quantities: ready && ready.stock > 0 ? { [ready.id]: 1 } : {} });
    const { data, error } = await supabase.from("customer_order_items").select(holderColumns)
      .in("variant_id", product.inventory_variants.map((variant) => variant.id)).in("customer_orders.status", heldStatuses).returns<Holder[]>();
    if (error) {
      console.error("No se pudo saber quién tiene el producto.", error);
      setErrorMessage("No se pudo cargar quién tiene apartado este producto.");
    }
    setHolders(data ?? []);
  }

  async function addChosen() {
    if (!chosen) return;
    for (const [variantId, quantity] of Object.entries(chosen.quantities)) {
      if (quantity > 0 && !(await add(variantId, quantity))) return;
    }
    setChosen(null);
    setScanned(null);
    setLookupKey((current) => current + 1);
    setSearch("");
    searchRef.current?.focus();
  }

  // El mismo precio que pondrá la base de datos al agregarlo ("price_order").
  function priceOf(product: Product, quantity: number) {
    const units = quantity + (cart?.items.reduce((sum, item) => sum + (item.product_id === product.id ? item.quantity : 0), 0) ?? 0);
    const wholesale = customer?.price_type ? customer.price_type === "wholesale" : (cart?.units ?? 0) + quantity >= wholesaleMinimum;
    const prices = [Number(product.retail_price), offerOf(product) ?? Number(product.retail_price)];
    if (wholesale) prices.push(Number(wholesalePrices[product.id]?.[tierFor(units)] ?? product.retail_price));
    return Math.min(...prices);
  }

  async function reloadCart() {
    if (!supabase || !customer) return;
    const { data, error } = await supabase.rpc("get_cart", { p_customer: customer.id });
    if (error) return showError(error);
    setCart(data as ServerCart | null);
  }

  /** La vendedora cambia el envío con el código máster: se pide cada vez y vale solo para este apartado. */
  async function saveShipping() {
    if (!supabase || !cart || !editingShipping) return;
    setBusy(true);
    setEditingShipping({ ...editingShipping, error: "" });
    const { data, error } = await supabase.rpc("set_shipping_with_master_code", { p_order: cart.id, p_shipping: toCharge(editingShipping.amount), p_code: editingShipping.code });
    setBusy(false);
    const fail = (text: string) => setEditingShipping({ ...editingShipping, code: "", error: text });
    if (error) {
      console.error("No se pudo cambiar el envío.", error);
      const known = Object.keys(errors).find((name) => error.message.includes(name));
      return fail(error.code === "PGRST202" ? masterCodeMissing : known ? errors[known] : "No se pudo cambiar el envío. Inténtalo otra vez.");
    }
    const answer = data as { result: MasterCodeResult; cart?: ServerCart };
    if (answer.result !== "ok") return fail(masterCodeErrors[answer.result]);
    setCart(answer.cart ?? null);
    setEditingShipping(null);
  }

  async function saveCharges(shipping: number | null, discount: number | null) {
    if (!supabase || !cart) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("admin_set_order_charges", { p_order: cart.id, p_shipping: shipping, p_discount: discount });
    setBusy(false);
    if (error) return showError(error);
    setCart(data as ServerCart);
    setEditingCharges(null);
  }

  async function saveBenefits(points: boolean | null, coupon: string | null) {
    if (!supabase || !customer) return;
    setBusy(true);
    const { data, error } = await supabase.rpc("set_cart_benefits", { p_points: points, p_coupon: coupon, p_customer: customer.id });
    setBusy(false);
    if (error) throw error;
    setCart(data as ServerCart);
  }

  // Reservado en otros carritos o agotado: cuando vuelva, la vendedora recibe una novedad con este cliente.
  async function askAlert(variantId: string) {
    if (!supabase || !customer) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("request_stock_alert", { p_variants: [variantId], p_customer: customer.id });
    setBusy(false);
    if (error) return showError(error);
    setAsked((current) => new Set(current).add(`${customer.id}:${variantId}`));
  }

  // El lector escribe el código y pulsa Enter: se agrega una unidad.
  async function scan() {
    const code = search.trim();
    if (!supabase || busy || !/^[0-9A-Za-z-]{6,32}$/.test(code) || !/\d{4}/.test(code)) return;
    const { data, error } = await supabase.from("inventory_variants").select("id").eq("barcode", code).maybeSingle<{ id: string }>();
    if (error) return showError(error);
    if (!data) return setErrorMessage(`Ningún artículo tiene el código ${code}.`);
    setSearch("");
    await add(data.id);
    searchRef.current?.focus();
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !customer || !cart) return;
    setBusy(true);
    setErrorMessage("");
    if (status === "reserved") {
      const { error } = await supabase.rpc("save_reserved_order", { p_order: cart.id, p_note: delivery.note });
      setBusy(false);
      if (error) return showError(error);
      reset();
      setNotice(`Apartado N.º ${cart.number} guardado para ${nameOf(customer)}.`);
      return;
    }
    let checkout;
    try {
      checkout = await checkoutData(delivery, due);
    } catch (error) {
      setBusy(false);
      setErrorMessage(error instanceof Error ? error.message : "No se pudo subir el comprobante. Inténtalo otra vez.");
      return;
    }
    const { data, error } = await supabase.rpc("confirm_order", {
      p_order: cart.id, p_total: charges.total, p_note: delivery.note, p_checkout: checkout, p_delivery: deliveryData(delivery), p_customer: customer.id,
    });
    if (error) {
      const { data: current } = await supabase.rpc("get_cart", { p_customer: customer.id });
      setCart(current as ServerCart | null);
      setBusy(false);
      return showError(error);
    }
    const { data: placed } = await supabase.from("customer_orders").select("delivery_date").eq("number", Number(data)).maybeSingle<{ delivery_date: string | null }>();
    setBusy(false);
    reset();
    setNotice(`Pedido N.º ${data} de ${nameOf(customer)} ${delivery.method === "agency" ? "guardado. Administración debe confirmar el pago" : "confirmado"}.${placed?.delivery_date ? ` Fecha aproximada de entrega: ${longDay(placed.delivery_date)}.` : ""}`);
    void askOrderNotices();
    window.dispatchEvent(new Event("winkel-orders"));
  }

  const homeAddress = customer ? [customer.address, customer.sector, customer.municipality, customer.province].filter(Boolean).join(", ") : "";
  const elsewhere = status === "confirmed" && delivery.other;
  const place = elsewhere ? delivery.address : status === "reserved" && cart?.delivery ? cart.delivery : customer;
  const rate = place ? rateFor(rates, place) : null;
  const charges = orderCharges(
    (cart?.items ?? []).map((item) => ({ amount: item.unit_price * item.quantity, onOffer: item.on_offer })),
    rate,
    { shipping: cart?.shipping_override ?? null, discount: cart?.discount_override ?? null },
    (cart?.promotions ?? []).map((promotion) => ({ amount: promotion.amount, onOffer: cart?.items.some((item) => item.product_id === promotion.product_id && item.on_offer) ?? false })),
    cart,
  );
  const paid = Number(cart?.paid ?? 0);
  const credit = Math.max(0, Math.min(Number(cart?.credit ?? 0), Math.round((charges.total - paid) * 100) / 100));
  const due = Math.max(0, Math.round((charges.total - paid - credit) * 100) / 100);
  const manualShipping = cart?.shipping_override != null;
  const manualDiscount = cart?.discount_override != null;
  const chosenUnits = Object.values(chosen?.quantities ?? {}).reduce((sum, quantity) => sum + quantity, 0);
  const chosenPrice = chosen ? priceOf(chosen.product, Math.max(1, chosenUnits)) : 0;
  const seeingVariant = chosen?.product.inventory_variants.find((variant) => variant.id === seeing);
  const toCharge = (text: string) => text.trim() === "" ? null : Number(text);

  /** Por foto: también antes de elegir el cliente. */
  const finder = (
    <>
      <PhotoLookup key={lookupKey} disabled={busy} onFound={(matches) => { setScanned(matches); setSearch(""); setChosen(null); }} />
      {!chosen && scanned && loadedFor === scanned && <p className={products.length === 0 ? "voucher-warning" : "voucher-good"} role="status">{products.length === 0 ? "No encontramos ese artículo entre los que se pueden vender." : scanned.exactIds.some((id) => products.some((product) => product.id === id)) ? `Es este artículo${scanned.photo ? `: ${scanned.photo.color}` : ""}. Tócalo para agregarlo.` : "No encontramos el mismo, pero estos se parecen."}</p>}
      {!chosen && products.length > 0 && (
        <ul className="order-results">
          {products.map((product) => {
            const stock = product.inventory_variants.reduce((sum, variant) => sum + variant.stock, 0);
            return (
              <li key={product.id}><button type="button" onClick={() => void pick(product)}>
                <Thumb photos={product.inventory_variant_images} />
                <span><strong>{product.name}</strong><small>{stock > 0 ? `${stock.toLocaleString("es-DO")} disponibles` : product.inventory_variants.some((variant) => reserved.has(variant.id)) ? "Reservado" : "Agotado"}</small></span>
                <span className="order-price">{scanned?.exactIds.includes(product.id) && <small className="staff-pill is-route">El de la foto</small>}{hot.has(product.id) && <small className="staff-pill is-route">🔥 Más vendido</small>}{offerOf(product) !== null && <small className="staff-pill is-out">{offerNames[product.offer_kind]}</small>}<strong>{money(priceOf(product, 1))}</strong></span>
              </button></li>
            );
          })}
        </ul>
      )}
    </>
  );

  return (
    <>
      <div className="staff-heading"><h1>Nuevo pedido</h1><Link className="staff-button is-light" href="/admin/pedidos?estado=reserved">Ver apartados</Link></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {blocked && <CodeCancelled status={blocked.permanently_cancelled ? "permanent" : "cancelled"} customer={`${nameOf(blocked)} · ${blocked.code}`} t={spanish} onClose={() => setBlocked(null)} />}
      {!customer ? (
        <>
        <section className="staff-card">
          {finder}
          {chosen && <p className="voucher-good" role="status"><strong>{chosen.product.name}</strong> elegido. Ahora busca el cliente aquí abajo para hacerle el apartado. <button className="staff-button is-light" type="button" onClick={() => setChosen(null)}>Quitar</button></p>}
        </section>
        <section className="staff-card">
          <label className="staff-field">Cliente: nombre, código o teléfono<input type="search" autoFocus autoComplete="off" value={customerSearch} onChange={(event) => setCustomerSearch(event.target.value)} /></label>
          <ul className="staff-list">
            {customers.map((item) => (
              <li key={item.id}>
                <span><strong>{nameOf(item)}</strong><br />{item.code} · {item.phone ? formatPhone(item.phone) : "Sin teléfono"}</span>
                {item.is_active && item.needs_data ? <Link className="staff-pill" href="/admin/clientes">Datos por completar</Link>
                  : <span className="staff-row-buttons">{!item.is_active && <span className="staff-pill is-out">Código cancelado</span>}<button className="staff-button" type="button" disabled={busy} onClick={() => void choose(item)}>Elegir</button></span>}
              </li>
            ))}
          </ul>
          {plain(customerSearch).length >= 2 && customers.length === 0 && <p>Sin resultados. Si es nuevo, regístralo en <Link href="/admin/clientes">Clientes</Link>.</p>}
        </section>
        </>
      ) : (
        <div className="order-desk">
          <div>
            <section className="staff-card order-client">
              <span className="staff-avatar" aria-hidden="true">{customer.first_name[0]}{customer.last_name?.[0]}</span>
              <span><strong>{nameOf(customer)}</strong> <span className="staff-pill is-route">{priceTypes[customer.price_type ?? "none"]}</span><br />{customer.code}{customer.phone && ` · ${formatPhone(customer.phone)}`}<br />{homeAddress}</span>
              <button className="staff-button is-light" type="button" onClick={reset}>Cambiar</button>
            </section>

            {cart && <p className="staff-card voucher-warning" role="status"><strong>El cliente ya tiene un pedido en apartado: el N.º {cart.number}{cart.source === "web" && ", hecho en la página web"}.</strong> Lo que agregues entra en ese mismo pedido.</p>}

            <section className="staff-card">
              <label className="staff-field order-search">Buscar producto: escribe el nombre o pásalo por el lector<input ref={searchRef} type="search" autoFocus autoComplete="off" value={search} onChange={(event) => { setSearch(event.target.value); setScanned(null); setChosen(null); }} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); void scan(); } }} /></label>
              {finder}
              {chosen && (
                <div className="order-pick">
                  <header><span><strong>{chosen.product.name}</strong>{hot.has(chosen.product.id) && <small className="staff-pill is-route">🔥 Más vendido</small>}{offerOf(chosen.product) !== null && <small className="staff-pill is-out">{offerNames[chosen.product.offer_kind]}</small>}</span><button className="staff-button is-light" type="button" onClick={() => setChosen(null)}>Elegir otro</button></header>
                  <ul>
                    {chosen.product.inventory_variants.map((variant) => {
                      const own = holders?.filter((holder) => holder.variant_id === variant.id) ?? [];
                      const held = own.reduce((sum, holder) => sum + holder.quantity, 0);
                      const states = new Map<string, number>();
                      own.forEach((holder) => states.set(stateOfHolder(holder), (states.get(stateOfHolder(holder)) ?? 0) + holder.quantity));
                      const option = optionOf(variant);
                      const name = itemName({ product_name: chosen.product.name, option_name: option });
                      const waiting = asked.has(`${customer.id}:${variant.id}`);
                      return (
                        <li key={variant.id}>
                          <ItemPhoto variantId={variant.id} name={name}><Thumb photos={chosen.product.inventory_variant_images} option={variant} /><strong>{option || "Única opción"}</strong></ItemPhoto>
                          <span className="order-stock">
                            <span><small>Total</small><strong>{holders ? variant.stock + held : "…"}</strong></span>
                            <span><small>En pedidos</small>{held > 0
                              ? <button type="button" aria-label={`Ver quién tiene ${name}`} onClick={() => setSeeing(variant.id)}>{[...states].map(([state, quantity]) => <span key={state}>{state} <b>{quantity}</b></span>)}</button>
                              : <strong>{holders ? 0 : "…"}</strong>}</span>
                            <span><small>Disponible</small><strong className={variant.stock === 0 ? "is-out" : "is-free"}>{variant.stock}</strong></span>
                          </span>
                          {variant.stock > 0
                            ? <Stepper name={name} value={chosen.quantities[variant.id] ?? 0} min={0} max={Math.min(variant.stock, Math.max(0, roomFor(chosen.product.id) - chosenUnits + (chosen.quantities[variant.id] ?? 0)))} disabled={busy} onChange={(quantity) => setChosen({ ...chosen, quantities: { ...chosen.quantities, [variant.id]: quantity } })} />
                            : <button className="staff-button is-light" type="button" disabled={busy || waiting} onClick={() => void askAlert(variant.id)}>{waiting ? "✓ Te avisaremos" : "Notificarme"}</button>}
                        </li>
                      );
                    })}
                  </ul>
                  {roomFor(chosen.product.id) - chosenUnits <= 0 && <p className="voucher-warning">Llegaste al máximo: {productLimit} unidades de un mismo producto por pedido.</p>}
                  <footer>
                    <span><small>Precio por unidad</small><strong>{money(chosenPrice)}</strong></span>
                    <span><small>Cantidad</small><strong>{chosenUnits}</strong></span>
                    <span><small>Total</small><strong>{money(chosenPrice * chosenUnits)}</strong></span>
                    <button className="staff-button" type="button" disabled={busy || chosenUnits === 0} onClick={() => void addChosen()}>Agregar al pedido</button>
                  </footer>
                </div>
              )}
              {chosen && seeingVariant && <ProductHolders name={itemName({ product_name: chosen.product.name, option_name: optionOf(seeingVariant) })} holders={(holders ?? []).filter((holder) => holder.variant_id === seeing)} onClose={() => setSeeing(null)} />}
              {!chosen && search.trim().length >= 2 && products.length === 0 && <p>No hay productos con precio que se llamen así.</p>}
            </section>

            <section className="staff-card">
              <header><h2>{cart ? `Artículos del pedido N.º ${cart.number}` : "Artículos"}</h2>{cart && <span>{cart.units} {cart.units === 1 ? "artículo" : "artículos"} · {cart.wholesale ? "Al por mayor" : "Al detalle"}</span>}</header>
              {!cart ? <p>Todavía no hay artículos. Búscalos arriba; al agregarlos quedan apartados para {customer.first_name}.</p> : (
                <ul className="order-lines">
                  {cart.items.map((item) => (
                    <li key={item.variant_id}>
                      <ItemPhoto variantId={item.variant_id} name={itemName(item)}><Thumb photos={photos.filter((photo) => photo.product_id === item.product_id)} option={item} /><span><strong>{item.product_name}</strong>{item.option_name && <small>{item.option_name}</small>}<small>{money(item.unit_price)} por unidad{item.on_offer && <span className="staff-pill is-out">Oferta</span>}</small></span></ItemPhoto>
                      <Stepper name={itemName(item)} value={item.quantity} max={Math.min(item.available, item.quantity + roomFor(item.product_id))} disabled={busy} onChange={(quantity) => void setItem(item.variant_id, quantity)} />
                      <strong>{money(item.unit_price * item.quantity)}</strong>
                      <RemoveButton label={`Quitar ${itemName(item)} del pedido`} onClick={() => cart.items.length === 1 ? setEmptying(item.variant_id) : void setItem(item.variant_id, 0)} />
                    </li>
                  ))}
                </ul>
              )}
              {cart?.promotions.filter((promotion) => promotion.missing > 0 && promotion.variants.length > 0).map((promotion) => (
                <div className="cart-gift" key={promotion.id}><strong>🎁 {promotion.name}</strong><span>Agrega {promotion.missing} × {promotion.gift}:</span><div>{promotion.variants.map((variant) => <button className="staff-button" type="button" key={variant.id} disabled={busy} onClick={() => void setItem(variant.id, variant.quantity + Math.min(promotion.missing, variant.stock))}>{variant.name || "Agregar"}</button>)}</div></div>
              ))}
            </section>
            <CustomerReturns key={customer.id} customerId={customer.id} name={customer.first_name} />
          </div>

          <form className="staff-card order-form staff-order-form order-summary" onSubmit={save}>
            <label>Estado
              <select value={status} onChange={(event) => setStatus(event.target.value as typeof status)}>
                <option value="reserved">Apartado: va a seguir pidiendo</option>
                <option value="confirmed">Confirmado: ya terminó su pedido</option>
              </select>
            </label>
            {status === "reserved" ? (
              <>
                <label>Nota (opcional)<textarea rows={2} maxLength={500} value={delivery.note} onChange={(event) => setDelivery({ ...delivery, note: event.target.value })} /></label>
                {cart && (paid > 0 ? <p className="cart-address"><strong>Tiene un abono: no vence.</strong></p> : <p className="cart-address">Vence el {new Intl.DateTimeFormat("es-DO", { dateStyle: "medium" }).format(reservedUntil(cart.created_at))}.</p>)}
              </>
            ) : <DeliveryFields total={due} formatPrice={money} value={delivery} onChange={setDelivery} t={spanish} savedAddress={homeAddress} />}

            <dl className="order-totals">
              <div><dt>Subtotal</dt><dd>{money(charges.subtotal)}</dd></div>
              {cart?.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => <div key={promotion.id}><dt>🎁 {promotion.name}</dt><dd>−{money(promotion.amount)}</dd></div>)}
              <div><dt>Descuento{manualDiscount ? <small>Puesto por administración</small> : charges.promotion && <small>{promotionPercent}% por su compra</small>}</dt><dd>{charges.discount > 0 && "−"}{money(charges.discount)}</dd></div>
              {charges.coupon > 0 && <div><dt>Cupón {cart?.coupon?.code}</dt><dd>−{money(charges.coupon)}</dd></div>}
              {charges.points > 0 && <div><dt>Puntos usados</dt><dd>−{money(charges.points)}</dd></div>}
              <div><dt>Costo de envío{manualShipping ? <small>Puesto por administración</small> : charges.promotion ? <small>Gratis por su compra</small> : rate === null && cart && <small className="order-due">Su zona no tiene tarifa</small>}</dt><dd>{money(charges.shipping)}</dd></div>
              <div className="is-total"><dt>Total</dt><dd>{money(charges.total)}</dd></div>
              {paid > 0 && <div><dt>Abonado</dt><dd className="is-paid">−{money(paid)}</dd></div>}
              {credit > 0 && <div><dt>Saldo a favor<small>Se descuenta al confirmar</small></dt><dd className="is-paid">−{money(credit)}</dd></div>}
              {paid + credit > 0 && <div className="is-total"><dt>Debe</dt><dd>{money(due)}</dd></div>}
            </dl>
            {cart && !manualDiscount && !charges.promotion && <p className="cart-address">Le faltan {money(charges.missing)} en productos sin oferta para el {promotionPercent}% de descuento y envío gratis.</p>}
            {cart?.points !== undefined && <CartBenefits cart={cart} staff disabled={busy} earning={charges.total - charges.shipping} onChange={saveBenefits} t={spanish} />}
            {cart && (staff.role === "admin" || paid > 0) && <OrderDeposits order={{ id: cart.id, number: cart.number, total: cart.total, paid }} canEdit={staff.role === "admin"} onChanged={() => void reloadCart()} />}
            {staff.role === "admin" && cart && (editingCharges ? (
              <div className="order-charges">
                <label>Descuento (RD$)<input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Automático" value={editingCharges.discount} onChange={(event) => setEditingCharges({ ...editingCharges, discount: event.target.value })} /></label>
                <label>Envío (RD$)<input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Automático" value={editingCharges.shipping} onChange={(event) => setEditingCharges({ ...editingCharges, shipping: event.target.value })} /></label>
                <small>Pon 0 para quitarlo. Vacío es automático.</small>
                <button className="staff-button" type="button" disabled={busy} onClick={() => void saveCharges(toCharge(editingCharges.shipping), toCharge(editingCharges.discount))}>Aplicar</button>
                <button className="staff-button is-light" type="button" onClick={() => setEditingCharges(null)}>Volver</button>
              </div>
            ) : <button className="staff-button is-light" type="button" onClick={() => setEditingCharges({ shipping: cart.shipping_override?.toString() ?? "", discount: cart.discount_override?.toString() ?? "" })}>Cambiar envío o descuento</button>)}
            {staff.role === "seller" && cart && (editingShipping ? (
              <div className="order-charges" role="group" aria-label="Cambiar costo de envío">
                <label>Envío (RD$)<input autoFocus type="number" inputMode="decimal" min={0} step="0.01" placeholder="Tarifa de su zona" value={editingShipping.amount} onChange={(event) => setEditingShipping({ ...editingShipping, amount: event.target.value })} /></label>
                <label>Código máster<input type="password" inputMode="numeric" autoComplete="one-time-code" maxLength={10} value={editingShipping.code} onChange={(event) => setEditingShipping({ ...editingShipping, code: event.target.value.replace(/\D/g, "") })} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (editingShipping.code && !busy) void saveShipping(); } }} /></label>
                <small>Lo tiene el administrador principal. Vale para este cambio y este pedido; para otro, hay que ponerlo de nuevo.</small>
                {editingShipping.error && <small className="staff-error" role="alert">{editingShipping.error}</small>}
                <button className="staff-button" type="button" disabled={busy || !editingShipping.code || Number(editingShipping.amount) < 0} onClick={() => void saveShipping()}>Autorizar</button>
                <button className="staff-button is-light" type="button" onClick={() => setEditingShipping(null)}>Volver</button>
              </div>
            ) : <button className="staff-button is-light" type="button" onClick={() => setEditingShipping({ amount: String(charges.shipping), code: "", error: "" })}>Cambiar costo de envío</button>)}
            {cart && status === "confirmed" && <small>Al guardar, el cliente recibe su prefactura.</small>}
            <button className="staff-button order-save" type="submit" disabled={busy || !cart || editingCharges !== null || editingShipping !== null}>Guardar pedido</button>
          </form>
        </div>
      )}
      {emptying && cart && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="empty-title">
            <h2 id="empty-title">¿Seguro que deseas eliminar el pedido N.º {cart.number}?</h2>
            <p>Es el último artículo: si lo quitas, el apartado se elimina.</p>
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => { const variant = emptying; setEmptying(null); void setItem(variant, 0); }}>Aceptar</button><button className="staff-button is-light" type="button" autoFocus onClick={() => setEmptying(null)}>Cancelar</button></div>
          </div>
        </div>
      )}
    </>
  );
}
