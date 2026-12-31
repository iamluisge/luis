"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices, askOrderNoticesSoon } from "@/lib/ask-notices";
import { money, orderStatuses, statusColors, type OrderStatus } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Kind = "color" | "design" | "size";
type Variant = Record<Kind, string> & { id: string; option: string; stock: number };
export type ClearableProduct = { id: string; name: string; photo: string | null; variants: Variant[] };
/** Lo marcado de cada cosa. Sin nada marcado en una, valen todas. */
type Picked = Record<Kind, string[]>;
const kinds: { key: Kind; title: string }[] = [{ key: "color", title: "Color" }, { key: "design", title: "Diseño" }, { key: "size", title: "Talla" }];
const nothing: Picked = { color: [], design: [], size: [] };
type Holder = { id: string; number: number; status: OrderStatus; paid: number; dispatched: boolean; name: string; code: string | null; phone: string; units: number; options: string; only_this: boolean };
type Holders = { stock: number; orders: Holder[] };
type Cleared = { stock: number; carts: number; cart_units: number; kept: { number: number; name: string; paid: number }[] };

const missingStep = "Falta un paso: ejecuta en Supabase el archivo 20261230140000_clear_some_variants.sql.";
const problems: Record<string, string> = {
  STOCK_CHANGED: "Llegó mercancía de este producto mientras lo mirabas. Ya ves la cantidad nueva: revísala y confirma otra vez.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe.",
  TRANSFER_IN_REVIEW: "Tiene una transferencia por revisar. Confírmala o recházala en Pagos antes de quitárselo.",
  WRONG_STATUS: "Ese pedido ya cambió de estado.",
  NO_CHANGES: "Ese pedido ya no lleva este producto.",
};
const problemOf = (error: { code?: string; message: string }) => error.code === "PGRST202" ? missingStep : problems[error.message] ?? "No se pudo guardar. Inténtalo otra vez.";
const unitsText = (units: number) => units === 1 ? "1 unidad" : `${units} unidades`;
const isEditable = (order: Holder) => ["confirmed", "collecting", "preparing", "packed"].includes(order.status);

/** Saca del sistema todo lo que hay de un producto, después de preguntar, y deja decidir pedido por pedido lo que ya está confirmado o empacado. */
export default function ClearProduct({ product, scanned, reasons, onClose, onChanged }: { product: ClearableProduct; /** El color o diseño que salía en la foto con que se buscó. */ scanned?: string; reasons: string[]; onClose: () => void; onChanged: () => void }) {
  const choices = kinds.map(({ key, title }) => ({ key, title, values: [...new Set(product.variants.map((variant) => variant[key]).filter(Boolean))] })).filter(({ values }) => values.length > 1);
  const fromPhoto = scanned ? choices.find(({ values }) => values.includes(scanned)) : undefined;
  /** "all": el producto completo. "": todavía no lo ha dicho. */
  const [scope, setScope] = useState<"all" | "part" | "">(product.variants.length < 2 ? "all" : fromPhoto ? "part" : "");
  const [picked, setPicked] = useState<Picked>(fromPhoto ? { ...nothing, [fromPhoto.key]: [scanned!] } : nothing);
  const isPart = scope === "part";
  const chosen = !isPart ? product.variants : kinds.every(({ key }) => picked[key].length === 0) ? [] : product.variants.filter((variant) => kinds.every(({ key }) => picked[key].length === 0 || picked[key].includes(variant[key])));
  const isReady = scope !== "" && chosen.length > 0;
  /** Sin lista, el producto completo. */
  const variantIds = isPart ? chosen.map(({ id }) => id).join() : "";
  const partName = isPart ? kinds.flatMap(({ key }) => picked[key]).join(" · ") : "";
  const [holders, setHolders] = useState<Holders | null>(null);
  const [reason, setReason] = useState("");
  const [other, setOther] = useState("");
  const [asking, setAsking] = useState(false);
  const [cleared, setCleared] = useState<Cleared | null>(null);
  /** Los pedidos que se quedan con el producto. */
  const [left, setLeft] = useState<string[]>([]);
  const [asked, setAsked] = useState<Holder[] | null>(null);
  const [results, setResults] = useState<{ id: string; text: string; failed: boolean }[]>([]);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const turn = useRef(0);
  const load = useCallback(async () => {
    const mine = ++turn.current;
    if (!isReady) return;
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_product_holders", { p_product: product.id, p_variants: variantIds ? variantIds.split(",") : null });
    // Ya se eligió otra parte: esto es de la anterior.
    if (mine !== turn.current) return;
    if (error) {
      reportBackground("No se pudo saber quién tiene este producto.", error);
      return setErrorMessage(error.code === "PGRST202" ? missingStep : "No se pudo saber qué clientes lo tienen. Ciérralo e inténtalo otra vez.");
    }
    setHolders(data as Holders);
  }, [isReady, product.id, variantIds]);
  useEffect(() => { void load(); }, [load]);

  function choose(nextScope: "all" | "part", next: Picked) {
    setScope(nextScope);
    setPicked(next);
    setHolders(null);
    setLeft([]);
    setResults([]);
    setErrorMessage("");
  }

  const why = reason === "Otro" ? other.trim() : reason;
  const carts = holders?.orders.filter((order) => order.status === "reserved") ?? [];
  const orders = holders?.orders.filter(isEditable) ?? [];
  const paying = holders?.orders.filter((order) => order.status === "payment_review" || order.status === "payment_rejected") ?? [];
  const open = orders.filter((order) => !left.includes(order.id));
  const isEmpty = holders !== null && holders.stock === 0 && carts.length === 0;
  const canDecide = cleared !== null || isEmpty;

  async function clear() {
    if (!holders) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_clear_product", { p_product: product.id, p_seen: holders.stock, p_reason: why, p_variants: variantIds ? variantIds.split(",") : null });
    setBusy(false);
    setAsking(false);
    if (error) {
      console.error("No se pudo sacar la existencia.", error);
      setErrorMessage(problemOf(error));
    } else setCleared(data as Cleared);
    await load();
    onChanged();
  }

  /** De uno en uno: si uno falla, los demás siguen. */
  async function pull(list: Holder[]) {
    setBusy(true);
    setErrorMessage("");
    const supabase = getSupabaseBrowserClient()!;
    for (const order of list) {
      const { data, error } = await supabase.rpc("admin_pull_product", { p_product: product.id, p_order: order.id, p_variants: variantIds ? variantIds.split(",") : null });
      if (error) console.error("No se pudo quitar el producto del pedido.", error);
      const done = data as { voided: boolean; total: number; refund: number } | null;
      const text = error || !done ? `Pedido ${order.number} de ${order.name}: ${problemOf(error ?? { message: "" })}`
        : `✓ Pedido ${order.number} de ${order.name}: ${done.voided ? "quedó anulado, no llevaba nada más." : `se le quitó; ahora son ${money(Number(done.total))}.`}${order.status === "packed" ? " Sácalo también de la caja." : ""}${Number(done.refund) > 0 ? ` Había pagado de más: devuélvele ${money(Number(done.refund))} o ponlo como saldo a favor en Pagos y depósitos.` : ""}`;
      setResults((current) => [...current.filter(({ id }) => id !== order.id), { id: order.id, text, failed: Boolean(error) }]);
    }
    setBusy(false);
    setAsked(null);
    // Lo quitado espera su minuto; si un pedido quedó anulado, lo que vuelve se ofrece enseguida.
    askOrderNoticesSoon();
    void askOrderNotices().then(() => window.dispatchEvent(new Event("winkel-orders")));
    await load();
    onChanged();
  }

  const row = (order: Holder, actions = false) => (
    <li key={order.id}>
      <span><strong>{order.name}</strong><small>Pedido {order.number}{order.code && ` · ${order.code}`} · {order.phone}<br />{order.options}</small>{actions && order.only_this && <small className="adjust-less">No lleva nada más: si se lo quitas, el pedido se anula.</small>}{actions && order.dispatched && <small className="adjust-less">Ya va en camino con el delivery.</small>}</span>
      <span className="staff-pill" style={{ background: statusColors[order.status], color: "#fff" }}>{orderStatuses[order.status]}</span>
      {actions && (left.includes(order.id)
        ? <span className="staff-row-buttons"><small>Se queda con él</small><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setLeft(left.filter((id) => id !== order.id))}>Cambiar</button></span>
        : <span className="staff-row-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => setAsked([order])}>Quitárselo</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setLeft([...left, order.id])}>Dejárselo</button></span>)}
    </li>
  );

  return (
    <section className="staff-card clear-product" aria-label={`Sacar existencia de ${product.name}`}>
      <div className="clear-head">
        {product.photo && <Image src={product.photo} alt="" width={96} height={96} />}
        <div><h2>{product.name}</h2>{partName && <strong className="adjust-less">Solo: {partName}</strong>}<p>{!isReady ? `${unitsText(product.variants.reduce((sum, variant) => sum + variant.stock, 0))} disponibles en total` : !holders ? errorMessage ? "" : "Cargando…" : holders.stock === 0 ? "No queda ninguna disponible" : `${unitsText(holders.stock)} disponibles${isPart ? "" : " en total"}`}</p></div>
        <button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Cerrar</button>
      </div>
      {product.variants.length > 1 && !cleared && <>
        <h3>¿Qué quieres sacar?</h3>
        <div className="option-choices" role="group" aria-label="Qué se saca">
          <button type="button" aria-pressed={scope === "all"} disabled={busy} onClick={() => choose("all", nothing)}>El producto completo</button>
          <button type="button" aria-pressed={isPart} disabled={busy} onClick={() => choose("part", nothing)}>Solo una parte</button>
        </div>
        {isPart && choices.map(({ key, title, values }) => (
          <div key={key}>
            <strong>{title}</strong>
            <div className="option-choices" role="group" aria-label={title}>{values.map((value) => <button key={value} type="button" aria-pressed={picked[key].includes(value)} disabled={busy} onClick={() => choose("part", { ...picked, [key]: picked[key].includes(value) ? picked[key].filter((one) => one !== value) : [...picked[key], value] })}>{value} <small>({product.variants.filter((variant) => variant[key] === value).reduce((sum, variant) => sum + variant.stock, 0)})</small></button>)}</div>
          </div>
        ))}
        {isPart && fromPhoto && partName === scanned && <p className="voucher-good" role="status">Está marcado el de la foto: {scanned}. Compruébalo o cámbialo.</p>}
        {isPart && !isReady && <p>{partName ? "No existe esa combinación. Quita una de las marcas." : "Marca lo que quieres sacar. Puedes marcar más de uno."}</p>}
      </>}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {cleared && (
        <div className="voucher-good" role="status">
          <p>✓ Listo: {cleared.stock === 0 ? "ya no quedaba nada disponible" : `se sacaron ${unitsText(cleared.stock)}`}{cleared.carts > 0 && `, y ${cleared.cart_units} más de ${cleared.carts === 1 ? "1 apartado" : `${cleared.carts} apartados`}`}.</p>
        </div>
      )}
      {cleared?.kept.map((cart) => <p className="voucher-warning" key={cart.number}>El apartado {cart.number} de {cart.name} todavía lo tiene: abonó {money(Number(cart.paid))}, más de lo que le quedaría. Devuélvele la diferencia en Pagos y depósitos, y sácalo otra vez.</p>)}

      {holders && !cleared && !isEmpty && <>
        <ul className="clear-options">{chosen.filter(({ stock }) => stock > 0).map((variant) => <li key={variant.id}>{variant.option || "Única opción"}: <strong>{variant.stock}</strong></li>)}</ul>
        {carts.length > 0 && <><h3>{carts.length === 1 ? "1 cliente lo tiene apartado" : `${carts.length} clientes lo tienen apartado`}</h3><p>Al sacarlo se les quita del apartado. En su carrito les sale agotado, y tienen que eliminarlo para poder seguir. También les llega un WhatsApp.</p><ul className="staff-list">{carts.map((order) => row(order))}</ul></>}
        <h3>¿Por qué lo sacas?</h3>
        <div className="option-choices" role="group" aria-label="Motivo">{reasons.map((name) => <button key={name} type="button" aria-pressed={reason === name} onClick={() => setReason(name)}>{name}</button>)}</div>
        {reason === "Otro" && <label className="staff-field">¿Cuál es el motivo?<input maxLength={180} value={other} onChange={(event) => setOther(event.target.value)} /></label>}
        <button className="staff-button clear-all" type="button" disabled={busy || why.length < 3} onClick={() => setAsking(true)}>{isPart ? `Sacar solo ${partName}` : "Sacar toda la existencia"}</button>
      </>}

      {orders.length > 0 && <>
        <h3>{orders.length === 1 ? "1 pedido confirmado lo lleva" : `${orders.length} pedidos confirmados lo llevan`}</h3>
        {canDecide ? <>
          <p>Decide qué se hace con cada uno. A quien se lo quites le llega su prefactura nueva.</p>
          {open.length > 1 && <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => setAsked(open)}>Quitárselo a todos ({open.length})</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setLeft(orders.map(({ id }) => id))}>Dejárselo a todos</button></div>}
        </> : <p>A estos no se les quita solo: después de sacarlo decides uno por uno, o todos a la vez.</p>}
        <ul className="staff-list">{orders.map((order) => row(order, canDecide))}</ul>
      </>}
      {paying.length > 0 && <><h3>Con el pago sin resolver</h3><p>Resuelve primero su pago en Pagos y depósitos. Después puedes quitárselo aquí.</p><ul className="staff-list">{paying.map((order) => row(order))}</ul></>}
      {isEmpty && orders.length === 0 && paying.length === 0 && <p>Ningún cliente lo tiene en un apartado ni en un pedido por salir.</p>}
      {results.map((result) => <p key={result.id} className={result.failed ? "voucher-warning" : "voucher-good"} role={result.failed ? "alert" : "status"}>{result.text}</p>)}

      {asking && holders && (
        <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape" && !busy) setAsking(false); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="clear-title">
            <h2 id="clear-title">{isPart ? `¿Sacar solo «${partName}» de «${product.name}»?` : `¿Sacar todo «${product.name}» del sistema?`}</h2>
            <p>{holders.stock > 0 && `Se sacan ${unitsText(holders.stock)}${isPart ? ". Lo demás del producto se queda" : product.variants.length > 1 ? " de todos sus colores, diseños y tallas" : ""}. `}{carts.length > 0 && `Se le quita a ${carts.length === 1 ? "1 cliente que lo tiene apartado" : `${carts.length} clientes que lo tienen apartado`}. `}{isPart ? "Esa parte" : "El producto"} queda en cero; no se borra, porque sus facturas lo necesitan.</p>
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void clear()}>{busy ? "Sacando…" : isPart ? "Sí, sacarlo" : "Sí, sacar todo"}</button><button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={() => setAsking(false)}>No, volver</button></div>
          </div>
        </div>
      )}
      {asked && (
        <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape" && !busy) setAsked(null); }}>
          <div role="alertdialog" aria-modal="true" aria-labelledby="pull-title">
            <h2 id="pull-title">{asked.length === 1 ? `¿Quitárselo a ${asked[0].name}?` : `¿Quitárselo a los ${asked.length} clientes?`}</h2>
            <p>Se le manda la prefactura nueva a quien le quede algo más en su pedido.{asked.some(({ only_this }) => only_this) && ` ${asked.filter(({ only_this }) => only_this).length === 1 ? "1 pedido no lleva nada más y se anula" : `${asked.filter(({ only_this }) => only_this).length} pedidos no llevan nada más y se anulan`}: a ${asked.filter(({ only_this }) => only_this).length === 1 ? "ese cliente avísale" : "esos clientes avísales"} tú.`}</p>
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void pull(asked)}>{busy ? "Quitando…" : asked.length === 1 ? "Sí, quitárselo" : "Sí, a todos"}</button><button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={() => setAsked(null)}>No, volver</button></div>
          </div>
        </div>
      )}
    </section>
  );
}
