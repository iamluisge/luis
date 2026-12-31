"use client";

import Image from "next/image";
import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import PhotoLookup, { type PhotoMatches } from "@/components/photo-lookup";
import RemoveButton from "@/components/remove-button";
import { offerColumns, offerNames, stateOfDates, type OfferKind, type OfferState } from "@/lib/offers";
import { money, shortDate } from "@/lib/orders";
import { keep, recall } from "@/lib/panel-memory";
import { offerPrice, offerProblem } from "@/lib/price-safety";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Product = { id: string; name: string; retail_price: number; is_listed: boolean; inventory_variant_images?: { storage_path: string; sort_order: number }[]; inventory_product_costs?: { cost_price: number | null } | null };
/** Cómo se pone la oferta: rebajando un porcentaje, o con el precio exacto. */
type OfferWay = "percent" | "fixed";
type Tier = { min_quantity: number; price: number };
type Offer = Product & { offer_price: number | null; product_wholesale_offers: { price: number } | null; inventory_wholesale_tiers: Tier[]; offer_kind: OfferKind; offer_starts_at: string | null; offer_ends_at: string | null; inventory_variants: { stock: number }[] };
type Combo = { id: string; name: string; buy_quantity: number; gift_quantity: number; gift_price: number; starts_at: string; ends_at: string | null; gift: { name: string }; promotion_products: { inventory_products: { name: string } }[] };

const states: Record<OfferState, string> = { active: "Activa", scheduled: "Programada", ended: "Terminada" };
const productColumns = "id, name, retail_price, is_listed, inventory_variant_images(storage_path, sort_order)";
const costOf = (product: Product) => Number(product.inventory_product_costs?.cost_price ?? 0);
/** La primera foto del producto, para reconocerlo sin leer. */
function OfferPhoto({ product }: { product: Product }) {
  const [first] = [...product.inventory_variant_images ?? []].sort((one, other) => one.sort_order - other.sort_order);
  return first
    ? <Image className="offer-photo" src={getSupabaseBrowserClient()!.storage.from("product-images").getPublicUrl(first.storage_path).data.publicUrl} alt="" width={220} height={220} />
    : <span className="offer-photo">Sin foto</span>;
}
const quickPercents = [5, 10, 15, 20, 25, 30, 40, 50];
// Las casillas de fecha son de República Dominicana (UTC-4).
const toMoment = (value: string) => value ? new Date(`${value}:00-04:00`).toISOString() : null;
const period = (starts: string | null, ends: string | null) => [starts && stateOfDates(starts, null) === "scheduled" && `Empieza el ${shortDate(starts)}`, ends ? `Termina el ${shortDate(ends)}` : "Sin fecha de fin"].filter(Boolean).join(" · ");

/** Busca productos con precio, por nombre o por foto, y entrega el elegido. */
function ProductSearch({ label, pasteable = false, onPick }: { label: string; pasteable?: boolean; onPick: (product: Product) => void }) {
  const [search, setSearch] = useState("");
  const [scanned, setScanned] = useState<PhotoMatches | null>(null);
  /** Al cambiar, el buscador por foto empieza de nuevo. */
  const [lookupKey, setLookupKey] = useState(0);
  const [found, setFound] = useState<Product[] | null>(null);
  const [failed, setFailed] = useState(false);
  function find(text: string) {
    setSearch(text);
    if (scanned) { setScanned(null); setLookupKey((current) => current + 1); }
  }
  useEffect(() => {
    const text = search.trim();
    setFailed(false);
    setFound(null);
    if (scanned ? scanned.ids.length === 0 : text.length < 2) return setFound(scanned ? [] : null);
    let active = true;
    const timer = window.setTimeout(async () => {
      const priced = getSupabaseBrowserClient()!.from("inventory_products").select(`${productColumns}, inventory_product_costs(cost_price)`).eq("needs_data", false).not("retail_price", "is", null);
      const { data, error } = await (scanned ? priced.in("id", scanned.ids) : priced.ilike("name", `%${text.replace(/[%_\\]/g, "\\$&")}%`)).order("name").limit(12).returns<Product[]>();
      if (error) console.error("No se pudieron buscar los productos.", error);
      if (!active) return;
      if (error) return setFailed(true);
      // Por foto, del más al menos parecido.
      setFound(scanned ? scanned.ids.flatMap((id) => data.find((product) => product.id === id) ?? []) : data);
    }, scanned ? 0 : 250);
    return () => { active = false; window.clearTimeout(timer); };
  }, [search, scanned]);
  const isExact = scanned !== null && found !== null && found.some(({ id }) => scanned.exactIds.includes(id));
  return (
    <div className="offer-search">
      <label className="staff-field">{label}<input type="search" autoComplete="off" placeholder="Escribe el nombre" value={search} onChange={(event) => find(event.target.value)} /></label>
      <PhotoLookup key={lookupKey} pasteable={pasteable} onFound={(matches) => { setScanned(matches); setSearch(""); }} />
      {failed && <p className="staff-error" role="alert">No se pudo buscar. Inténtalo otra vez.</p>}
      {scanned && found && found.length > 0 && <p className="voucher-good" role="status">{isExact ? "Es este producto. Tócalo para elegirlo." : "No encontramos el mismo, pero estos se parecen."}</p>}
      {found && (found.length === 0 ? <p>{scanned ? "No encontramos ese producto ni uno parecido que tenga precio." : "No hay productos con precio que se llamen así."}</p> : <ul className="offer-found">{found.map((product) => <li key={product.id} className={scanned?.exactIds.includes(product.id) ? "is-exact" : undefined}><button type="button" onClick={() => { onPick(product); find(""); }}><OfferPhoto product={product} /><span><strong>{product.name}</strong><b>{money(Number(product.retail_price))}</b><small>{costOf(product) > 0 ? `Te costó ${money(costOf(product))}` : "Sin costo registrado"}</small></span></button></li>)}</ul>)}
    </div>
  );
}

function Dates({ starts, ends, required, onChange }: { starts: string; ends: string; required?: boolean; onChange: (starts: string, ends: string) => void }) {
  return <><label className="staff-field">Empieza (vacío: ahora)<input type="datetime-local" value={starts} onChange={(event) => onChange(event.target.value, ends)} /></label><label className="staff-field">Termina{required ? "" : " (vacío: hasta que la quites)"}<input type="datetime-local" required={required} min={starts || undefined} value={ends} onChange={(event) => onChange(starts, event.target.value)} /></label></>;
}

/** El primero es el más alto: de ese sale la oferta al por mayor. */
const firstPrice = (tiers: Tier[]) => Number(tiers.reduce<Tier | null>((first, tier) => !first || tier.min_quantity < first.min_quantity ? tier : first, null)?.price ?? 0);

/** Una de las dos ofertas, con lo que se gana en cada unidad. "value" es siempre el precio que queda. */
function OfferPrice({ title, normal, cost, way, value, onChange }: { title: string; normal: number; cost: number; way: OfferWay; value: string; onChange: (value: string) => void }) {
  const price = Number(value);
  const percent = price > 0 && price < normal ? Math.round((1 - price / normal) * 1000) / 10 : 0;
  /** Lo que escribió: con decimales, el calculado al revés no sale igual. */
  const [typed, setTyped] = useState(percent ? String(percent) : "");
  useEffect(() => { if (way === "fixed") setTyped(""); }, [way]);
  const problem = offerProblem(price, normal, cost) || (price >= normal ? `Debe ser menor que el precio de ahora, ${money(normal)}.` : "");
  const lowest = Math.floor(cost) + 1;
  const discount = (next: string) => {
    setTyped(next);
    onChange(Number(next) > 0 && Number(next) < 100 ? String(offerPrice(normal, Number(next))) : "");
  };
  const shown = typed || (percent ? String(percent) : "");
  return (
    <div className="offer-side offer-price">
      <h3>{title}</h3>
      <dl className="offer-facts">
        <div><dt>Precio de ahora</dt><dd>{money(normal)}</dd></div>
        <div><dt>Te costó</dt><dd>{cost > 0 ? money(cost) : "Sin costo"}</dd></div>
        <div><dt>Hoy ganas</dt><dd>{cost > 0 ? money(normal - cost) : "—"}</dd></div>
      </dl>
      {way === "percent" ? <>
        <div className="offer-quick" role="group" aria-label="Descuento">{quickPercents.map((quick) => <button key={quick} type="button" aria-pressed={Number(shown) === quick} disabled={cost > 0 && offerPrice(normal, quick) <= cost} onClick={() => discount(String(quick))}>{quick}%</button>)}</div>
        <label className="staff-field">O escribe otro descuento (%)<input required type="number" inputMode="decimal" min="0.1" max="99" step="0.1" placeholder="Por ejemplo: 12" value={shown} onChange={(event) => discount(event.target.value)} /></label>
      </> : <>
        <label className="staff-field">Se venderá a (RD$)<input required type="number" inputMode="decimal" min="0.01" max={normal - 0.01} step="0.01" placeholder="Escribe el precio" value={value} onChange={(event) => onChange(event.target.value)} /></label>
        {cost > 0 && <p>{lowest < normal ? <>Para no perder, ponle entre <strong>{money(lowest)}</strong> y menos de <strong>{money(normal)}</strong>.</> : "Con lo que te costó, no le puedes bajar el precio sin perder dinero."}</p>}
      </>}
      {price > 0 && !problem && <p className="offer-result" role="status"><span>Precio de oferta <strong>{money(price)}</strong></span><span>Descuento <strong>{percent}%</strong></span>{cost > 0 && <span>Ganas en cada uno <strong>{money(Math.round((price - cost) * 100) / 100)}</strong></span>}</p>}
      {problem && <p className="staff-error repeated-photo offer-losing" role="alert">⚠️ {problem}</p>}
    </div>
  );
}

/** "withRetail" null: todavía no ha dicho si la oferta es también al detalle. */
const emptyOffer = { wholesale: "", retail: "", withRetail: null as boolean | null, kind: "offer" as OfferKind, starts: "", ends: "" };
const emptyCombo = { name: "", buy: "2", giftQuantity: "1", free: true, giftPrice: "", starts: "", ends: "" };

export default function AdminOffers() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [offers, setOffers] = useState<Offer[] | null>(() => recall<Offer[]>(staff.id, "ofertas") ?? null);
  const [combos, setCombos] = useState(() => recall<Combo[]>(staff.id, "combos") ?? []);
  const [product, setProduct] = useState<Product | null>(null);
  /** Lo que costó el elegido; sin él, la base de datos lo comprueba al guardar. */
  const [cost, setCost] = useState(0);
  /** Su primer precio al por mayor. Null: cargando. 0: no tiene. */
  const [wholesale, setWholesale] = useState<number | null>(null);
  const [offer, setOffer] = useState(emptyOffer);
  const [way, setWay] = useState<OfferWay>("percent");
  const [bought, setBought] = useState<Product[]>([]);
  const [gift, setGift] = useState<Product | null>(null);
  const [combo, setCombo] = useState(emptyCombo);
  const [ending, setEnding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    const [{ data, error }, { data: rows, error: combosError }] = await Promise.all([
      supabase.from("inventory_products").select(`${productColumns}, ${offerColumns}, inventory_variants(stock), inventory_wholesale_tiers(min_quantity, price), product_wholesale_offers(price)`).not("offer_set_at", "is", null).order("name").returns<Offer[]>(),
      supabase.from("promotions").select("id, name, buy_quantity, gift_quantity, gift_price, starts_at, ends_at, gift:inventory_products!promotions_gift_product_id_fkey(name), promotion_products(inventory_products(name))").order("created_at", { ascending: false }).limit(100).returns<Combo[]>(),
    ]);
    if (error || combosError) {
      console.error("No se pudieron cargar las ofertas.", error ?? combosError);
      return setErrorMessage("No se pudieron cargar las ofertas. Recarga la página.");
    }
    setOffers(data);
    setCombos(rows);
    keep(staff.id, "ofertas", data);
    keep(staff.id, "combos", rows);
  }, [staff.id]);
  useEffect(() => { if (isAdmin) void load(); }, [isAdmin, load]);
  const productId = product?.id;
  useEffect(() => {
    setCost(0);
    setWholesale(null);
    if (!productId) return;
    let active = true;
    void getSupabaseBrowserClient()!.from("inventory_wholesale_tiers").select("min_quantity, price").eq("product_id", productId).returns<Tier[]>().then(({ data, error }) => {
      if (error) console.error("No se pudieron leer los precios al por mayor.", error);
      if (!active) return;
      if (error) setErrorMessage("No se pudieron cargar los precios de este producto. Recarga la página.");
      else setWholesale(firstPrice(data));
    });
    void getSupabaseBrowserClient()!.from("inventory_product_costs").select("cost_price").eq("product_id", productId).maybeSingle<{ cost_price: number }>().then(({ data, error }) => {
      if (error) console.error("No se pudo leer el costo del producto.", error);
      if (active) setCost(Number(data?.cost_price ?? 0));
    });
    return () => { active = false; };
  }, [productId]);
  if (!isAdmin) return <p>Solo la administración puede poner ofertas.</p>;

  async function run(name: string, values: Record<string, unknown>, success: string) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    setBusy(false);
    setEnding(null);
    if (error) {
      console.error("No se pudo guardar la oferta.", error);
      setErrorMessage(error.message.includes("OFFER_BELOW_COST") ? "No se puede: con uno de esos precios lo venderías al costo o por menos, y perderías dinero. Pon un descuento menor." : error.message.includes("INVALID_OFFER") ? "Revisa los precios y las fechas: cada oferta debe ser menor que su precio de ahora, al detalle no puede ser más barata que al por mayor, y la fecha de fin va después de hoy." : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
    setNotice(success);
    await load();
    return true;
  }

  const normal = Number(product?.retail_price);
  const isUpsideDown = offer.withRetail === true && Number(offer.retail) > 0 && Number(offer.retail) < Number(offer.wholesale);
  const isLosing = Boolean(offerProblem(Number(offer.wholesale), wholesale ?? 0, cost)) || offer.withRetail === true && Boolean(offerProblem(Number(offer.retail), normal, cost));

  async function saveOffer(event: FormEvent) {
    event.preventDefault();
    if (!product || isLosing || isUpsideDown || offer.withRetail === null) return;
    const timed = offer.kind === "offer";
    if (await run("admin_set_offer", { p_product: product.id, p_wholesale: Number(offer.wholesale), p_retail: offer.withRetail ? Number(offer.retail) : null, p_kind: offer.kind, p_starts: timed ? toMoment(offer.starts) : null, p_ends: timed ? toMoment(offer.ends) : null }, `${product.name} quedó en ${offerNames[offer.kind].toLowerCase()} a ${money(Number(offer.wholesale))} al por mayor${offer.withRetail ? ` y a ${money(Number(offer.retail))} al detalle` : ""}.${product.is_listed ? "" : " Ojo: este producto no sale en la página web."}`)) {
      setProduct(null);
      setOffer(emptyOffer);
    }
  }

  async function saveCombo(event: FormEvent) {
    event.preventDefault();
    if (!gift || bought.length === 0) return;
    if (await run("admin_add_promotion", { p_name: combo.name, p_products: bought.map((item) => item.id), p_buy: Number(combo.buy), p_gift: gift.id, p_gift_quantity: Number(combo.giftQuantity), p_gift_price: combo.free ? 0 : Number(combo.giftPrice), p_starts: toMoment(combo.starts), p_ends: toMoment(combo.ends) }, `Combo «${combo.name}» guardado.`)) {
      setBought([]);
      setGift(null);
      setCombo(emptyCombo);
    }
  }

  const suggested = bought.length > 0 && gift ? `Lleva ${combo.buy} ${bought.length === 1 ? bought[0].name : "de los productos elegidos"} y ${combo.free ? "te regalamos" : "llévate"} ${combo.giftQuantity} ${gift.name}${combo.free ? "" : ` a ${money(Number(combo.giftPrice) || 0)}`}`.slice(0, 120) : "";
  const pill = (state: OfferState) => <span className={`staff-pill${state === "active" ? " is-done" : state === "ended" ? " is-out" : ""}`}>{states[state]}</span>;

  return (
    <>
      <div className="staff-heading"><h1>Ofertas</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      <section className="staff-card">
        <h2>Poner un artículo en oferta</h2>
        <div className="offer-ask offer-ways" role="group" aria-label="¿Cómo quieres poner la oferta?">
          <h3>¿Cómo quieres poner la oferta?</h3>
          <button className="staff-button is-light" type="button" aria-pressed={way === "percent"} onClick={() => setWay("percent")}><strong>Por descuento</strong><small>5%, 10% o el que quieras</small></button>
          <button className="staff-button is-light" type="button" aria-pressed={way === "fixed"} onClick={() => setWay("fixed")}><strong>Precio fijo</strong><small>El precio exacto al que se venderá</small></button>
        </div>
        {!product ? <ProductSearch label="Producto" pasteable onPick={setProduct} /> : (
          <form className="offer-form" onSubmit={(event) => void saveOffer(event)}>
            <p className="offer-chosen"><OfferPhoto product={product} /><strong>{product.name}</strong> <button className="staff-button is-light" type="button" onClick={() => { setProduct(null); setOffer(emptyOffer); }}>Cambiar</button></p>
            <label className="staff-field">Tipo<select value={offer.kind} onChange={(event) => setOffer({ ...offer, kind: event.target.value as OfferKind })}><option value="offer">Oferta por tiempo definido</option><option value="clearance">Liquidación: hasta agotar existencias</option></select></label>
            {offer.kind === "offer" && <Dates required starts={offer.starts} ends={offer.ends} onChange={(starts, ends) => setOffer({ ...offer, starts, ends })} />}
            {wholesale === 0 ? <p className="staff-error" role="alert">Este producto no tiene precios al por mayor. Ponlos primero en Lista de precios.</p> : wholesale !== null && <>
              <OfferPrice title="Oferta al por mayor (sobre el precio 1)" normal={wholesale} cost={cost} way={way} value={offer.wholesale} onChange={(value) => setOffer({ ...offer, wholesale: value })} />
              <div className="offer-ask" role="group" aria-label="¿Quieres ponerla también al detalle?">
                <h3>¿Quieres ponerla también al detalle?</h3>
                <button className="staff-button is-light" type="button" aria-pressed={offer.withRetail === true} onClick={() => setOffer({ ...offer, withRetail: true })}>Sí, también al detalle</button>
                <button className="staff-button is-light" type="button" aria-pressed={offer.withRetail === false} onClick={() => setOffer({ ...offer, withRetail: false, retail: "" })}>No, solo al por mayor</button>
              </div>
              {offer.withRetail && <OfferPrice title="Oferta al detalle" normal={normal} cost={cost} way={way} value={offer.retail} onChange={(value) => setOffer({ ...offer, retail: value })} />}
              {isUpsideDown && <p className="staff-error" role="alert">Al detalle no puede ser más barata que al por mayor.</p>}
            </>}
            <button className="staff-button" type="submit" disabled={busy || !wholesale || isLosing || isUpsideDown || offer.withRetail === null}>Guardar oferta</button>
          </form>
        )}
        <p>Los productos en oferta no suman para el 5% de descuento con envío gratis. Si al cliente le toca un precio por cantidad más bajo que la oferta, paga el más bajo.</p>
        {offers && offers.length > 0 && (
          <ul className="contact-list offer-list">
            {offers.map((item) => (
              <li key={item.id}>
                <OfferPhoto product={item} />
                <span><strong>{item.name}</strong><small>{offerNames[item.offer_kind]} · quedan {item.inventory_variants.reduce((sum, variant) => sum + variant.stock, 0)}{!item.is_listed && " · no sale en la web"}</small></span>
                <span>{item.product_wholesale_offers && <strong>Al por mayor: <del>{money(firstPrice(item.inventory_wholesale_tiers))}</del> {money(Number(item.product_wholesale_offers.price))}</strong>}{item.offer_price !== null && <strong>Al detalle: <del>{money(Number(item.retail_price))}</del> {money(Number(item.offer_price))}</strong>}<small>{item.offer_kind === "clearance" ? "Hasta agotar existencias" : period(item.offer_starts_at, item.offer_ends_at)}</small></span>
                <span className="order-actions">{pill(stateOfDates(item.offer_starts_at, item.offer_ends_at))}<button className="staff-button is-light" type="button" disabled={busy} onClick={() => void run("admin_set_offer", { p_product: item.id, p_wholesale: null }, `${item.name} volvió a su precio normal.`)}>Quitar oferta</button></span>
              </li>
            ))}
          </ul>
        )}
        {offers?.length === 0 && <p>No hay artículos en oferta.</p>}
      </section>

      <section className="staff-card">
        <h2>Crear un combo</h2>
        <p>Por ejemplo: por la compra de 2 tenis, 1 aceite gratis. Para un «compra 2 y lleva 3», elige el mismo producto en los dos lados.</p>
        <form className="offer-form" onSubmit={(event) => void saveCombo(event)}>
          <div className="offer-side">
            <h3>1. El cliente compra</h3>
            <label className="staff-field">Cantidad<input required type="number" inputMode="numeric" min={1} max={100} value={combo.buy} onChange={(event) => setCombo({ ...combo, buy: event.target.value })} /></label>
            {bought.length > 0 && <ul className="staff-list">{bought.map((item) => <li key={item.id}><OfferPhoto product={item} /><span>{item.name}</span><RemoveButton label={`Quitar ${item.name}`} onClick={() => setBought(bought.filter((other) => other.id !== item.id))} /></li>)}</ul>}
            <ProductSearch label={bought.length ? "Agregar otro producto que también vale" : "De este producto"} onPick={(item) => setBought((current) => current.some((other) => other.id === item.id) ? current : [...current, item])} />
          </div>
          <div className="offer-side">
            <h3>2. Y se lleva</h3>
            <label className="staff-field">Cantidad<input required type="number" inputMode="numeric" min={1} max={20} value={combo.giftQuantity} onChange={(event) => setCombo({ ...combo, giftQuantity: event.target.value })} /></label>
            {gift ? <p className="offer-chosen"><OfferPhoto product={gift} /><strong>{gift.name}</strong> · {money(Number(gift.retail_price))}{costOf(gift) > 0 && ` · te costó ${money(costOf(gift))}`} <button className="staff-button is-light" type="button" onClick={() => setGift(null)}>Cambiar</button></p> : <ProductSearch label="De este producto" onPick={setGift} />}
            {gift && !gift.is_listed && <p className="voucher-warning">Este producto no sale en la web: el combo solo funcionará en el sistema interno.</p>}
            <label className="staff-field">Cómo<select value={combo.free ? "free" : "price"} onChange={(event) => setCombo({ ...combo, free: event.target.value === "free" })}><option value="free">Gratis</option><option value="price">A un precio especial</option></select></label>
            {!combo.free && <label className="staff-field">Precio de cada uno (RD$)<input required type="number" inputMode="decimal" min="0.01" step="0.01" max={gift ? Number(gift.retail_price) - 0.01 : undefined} value={combo.giftPrice} onChange={(event) => setCombo({ ...combo, giftPrice: event.target.value })} /></label>}
          </div>
          <div className="offer-side">
            <h3>3. Cómo lo verá el cliente</h3>
            <label className="staff-field">Nombre del combo<input required minLength={3} maxLength={120} placeholder="Lleva 2 tenis y te regalamos 1 aceite" value={combo.name} onChange={(event) => setCombo({ ...combo, name: event.target.value })} /></label>
            {suggested && suggested !== combo.name && <button className="staff-button is-light" type="button" onClick={() => setCombo({ ...combo, name: suggested })}>Usar: «{suggested}»</button>}
            <Dates starts={combo.starts} ends={combo.ends} onChange={(starts, ends) => setCombo({ ...combo, starts, ends })} />
          </div>
          <button className="staff-button" type="submit" disabled={busy || !gift || bought.length === 0}>Guardar combo</button>
        </form>
        {combos.length > 0 && (
          <ul className="contact-list">
            {combos.map((item) => {
              const state = stateOfDates(item.starts_at, item.ends_at);
              return (
                <li key={item.id} className={state === "ended" ? "is-gone" : undefined}>
                  <span><strong>{item.name}</strong><small>Compra {item.buy_quantity} de: {item.promotion_products.map((entry) => entry.inventory_products.name).join(", ")}</small></span>
                  <span><strong>{item.gift_quantity} × {item.gift.name} {Number(item.gift_price) === 0 ? "gratis" : `a ${money(Number(item.gift_price))}`}</strong><small>{period(item.starts_at, item.ends_at)}</small></span>
                  <span className="order-actions">{pill(state)}{state !== "ended" && (ending === item.id ? <><button className="staff-button" type="button" disabled={busy} onClick={() => void run("admin_end_promotion", { p_promotion: item.id }, `Combo «${item.name}» terminado.`)}>Sí, terminar</button><button className="staff-button is-light" type="button" onClick={() => setEnding(null)}>No</button></> : <button className="staff-button is-light" type="button" onClick={() => setEnding(item.id)}>Terminar</button>)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}
