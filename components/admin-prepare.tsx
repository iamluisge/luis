"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import ItemPhoto from "@/components/item-photo";
import MasterCodeField from "@/components/master-code-field";
import OrderHistory, { logPrint } from "@/components/order-history";
import { PackageJob, warmPrinter } from "@/components/print";
import ReprintCode from "@/components/reprint-code";
import { reportBackground } from "@/lib/background-error";
import { beep } from "@/lib/beep";
import { masterCodeErrors, masterCodeMissing, ownerCodeMissing, type MasterCodeResult } from "@/lib/master-code";
import { customerName, itemName, orderColumns, orderStatuses, routeOf, type Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const scanErrors: Record<string, string> = {
  NOT_IN_ORDER: "Ese artículo no va en este pedido.",
  ALREADY_COMPLETE: "Ya pasaste todas las unidades de ese artículo. Esta sobra.",
  WRONG_STATUS: "Este pedido ya no se está preparando. Recarga la página.",
};

type Props = {
  id: string;
  /** El pedido que ya estaba en la lista: se muestra al instante y se pone al día por detrás. */
  initial?: Order;
  onBack?: (status: "packed" | "preparing") => void;
  /** Recién empacado: la lista imprime sus hojas y vuelve a Recolectando, donde esperan los que faltan. */
  onPacked?: (order: Order) => void;
};

/** Desde más de 3 hojas de embalaje o de «Frágil» se confirma la cantidad, para no gastar papel por un error. */
const sheetsWithoutAsking = 3;

export default function AdminPrepare({ id, initial, onBack, onPacked }: Props) {
  const router = useRouter();
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [order, setOrder] = useState<Order | null>(() => initial ? { ...initial, status: initial.status === "collecting" ? "preparing" : initial.status } : null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ good: boolean; text: string; variant?: string } | null>(null);
  const [packages, setPackages] = useState("");
  const [fragile, setFragile] = useState("");
  const [isFragile, setIsFragile] = useState(false);
  /** Pidió muchas hojas: se pregunta antes de imprimirlas. */
  const [sure, setSure] = useState(false);
  /** El código máster, mientras se escribe; nulo si no se está usando. */
  const [master, setMaster] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  /** Al terminar de imprimir se vuelve a la lista; si solo se reimprime, no. */
  const [leaving, setLeaving] = useState(false);
  /** Reimprimir pide el código máster, menos al administrador principal. */
  const [askingCode, setAskingCode] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  /** Antes de ponerlo al día, las cuentas de la lista podrían ser viejas. */
  const ready = useRef(false);
  // El lector puede ir más rápido que la conexión: las lecturas se atienden en orden.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  /** Lo último que se sabe, aunque la pantalla todavía no se haya pintado. */
  const orderRef = useRef(order);
  const show = useCallback((next: Order) => {
    orderRef.current = next;
    setOrder(next);
  }, []);
  const canUse = staff.role === "admin" || staff.role === "packer";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("customer_orders").select(orderColumns).eq("id", id).maybeSingle<Order>();
    if (error || !data) {
      if (error) reportBackground("No se pudo cargar el pedido.", error);
      setErrorMessage(error ? "No se pudo cargar el pedido. Recarga la página." : "Ese pedido no existe.");
      return;
    }
    if (data.status === "collecting") {
      const { error: startError } = await supabase.rpc("start_preparing", { p_order: id });
      if (startError) {
        console.error("No se pudo empezar a preparar el pedido.", startError);
        setErrorMessage("No se pudo empezar a preparar el pedido. Recarga la página.");
        return;
      }
      data.status = "preparing";
      window.dispatchEvent(new Event("winkel-orders"));
    }
    ready.current = true;
    show(data);
  }, [id, show, supabase]);

  useEffect(warmPrinter, []);
  useEffect(() => {
    // Las lecturas esperan a que el pedido esté abierto en el sistema.
    if (canUse) queueRef.current = load();
  }, [canUse, load]);

  const pending = order?.customer_order_items.reduce((total, item) => total + item.quantity - item.scanned, 0) ?? 0;
  const scanning = order?.status === "preparing" && pending > 0;
  useEffect(() => {
    if (scanning) inputRef.current?.focus();
  }, [scanning]);

  if (!canUse) return <p>Tu puesto no tiene acceso a preparar pedidos.</p>;
  if (!order) return errorMessage ? <p className="staff-card staff-error" role="alert">{errorMessage}</p> : <p>Cargando…</p>;

  function scan(event: FormEvent) {
    event.preventDefault();
    const barcode = code.trim();
    setCode("");
    if (!supabase || !barcode) return;
    audioRef.current ??= new AudioContext();
    const audio = audioRef.current;
    const mark = (variant: string, change: (scanned: number) => number) => {
      const current = orderRef.current;
      if (current) show({ ...current, customer_order_items: current.customer_order_items.map((item) => item.variant_id === variant ? { ...item, scanned: change(item.scanned) } : item) });
    };
    // Suena y se marca enseguida; el sistema lo confirma por detrás.
    const known = ready.current && orderRef.current?.customer_order_items.find((item) => item.inventory_variants?.barcode === barcode && item.scanned < item.quantity)?.variant_id;
    if (known) {
      beep(audio, true);
      setResult({ good: true, text: "Correcto", variant: known });
      mark(known, (scanned) => scanned + 1);
    }
    queueRef.current = queueRef.current.then(async () => {
      const { data, error } = await supabase.rpc("scan_order_item", { p_order: id, p_barcode: barcode });
      if (!known || error) beep(audio, !error);
      if (error) {
        if (known) mark(known, (scanned) => Math.max(0, scanned - 1));
        const reason = Object.keys(scanErrors).find((name) => error.message.includes(name));
        if (!reason) console.error("No se pudo registrar la lectura.", error);
        // Puede ser el código máster: si no es de una mercancía, se prueba enseguida, sin escribirlo en la pantalla.
        if (reason === "NOT_IN_ORDER" && /^\d{6,10}$/.test(barcode)) {
          const { data: product, error: productError } = await supabase.from("inventory_variants").select("barcode").eq("barcode", barcode);
          if (productError || product.some((variant) => variant.barcode === barcode)) return setResult({ good: false, text: scanErrors[reason] });
          setResult(null);
          return completeWithMaster(barcode);
        }
        setResult({ good: false, text: `${reason ? scanErrors[reason] : "No se pudo registrar. Pásalo otra vez."} (${barcode})` });
        return;
      }
      if (known) return;
      const { variant_id: variant, scanned } = data as { variant_id: string; scanned: number };
      setResult({ good: true, text: "Correcto", variant });
      mark(variant, () => scanned);
    });
  }

  // Da por pasados todos los artículos y sigue con las hojas de embalaje, como siempre.
  async function completeWithMaster(masterCode: string) {
    if (!supabase || (!masterCode && !staff.isOwner) || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("complete_with_master_code", { p_order: id, p_code: masterCode });
    setBusy(false);
    if (error) {
      console.error("No se pudo usar el código máster.", error);
      return setErrorMessage(error.code === "PGRST202" ? masterCodeMissing : error.message.includes("WRONG_STATUS") ? scanErrors.WRONG_STATUS : "No se pudo comprobar el código. Inténtalo otra vez.");
    }
    const answer = data as MasterCodeResult;
    if (answer !== "ok") {
      setMaster("");
      return setErrorMessage(staff.isOwner ? ownerCodeMissing : masterCodeErrors[answer]);
    }
    setMaster(null);
    setResult(null);
    await load();
  }

  async function pack(event: FormEvent) {
    event.preventDefault();
    if (!supabase || busy) return;
    if (!sure && (Number(packages) > sheetsWithoutAsking || (isFragile && Number(fragile) > sheetsWithoutAsking))) return setSure(true);
    setSure(false);
    setBusy(true);
    setErrorMessage("");
    await queueRef.current;
    const { error } = await supabase.rpc("pack_order", { p_order: id, p_packages: Number(packages), p_fragile: isFragile ? Number(fragile) : 0 });
    setBusy(false);
    if (error) {
      console.error("No se pudo empacar el pedido.", error);
      setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
      return;
    }
    // Hacen falta los códigos de los paquetes para imprimir las hojas.
    await load();
    window.dispatchEvent(new Event("winkel-orders"));
    const packed = orderRef.current;
    if (packed?.status !== "packed") return;
    void logPrint([{ id }], "package");
    if (onPacked) return onPacked(packed);
    setLeaving(true);
    setPrinting(true);
  }

  function reprint() {
    setAskingCode(false);
    void logPrint([{ id }], "package");
    setPrinting(true);
  }

  const done = order.units - pending;
  const isPacked = order.status === "packed";
  return (
    <>
      <div className="staff-heading">
        <div><h1>Pedido N.º {order.number}</h1><p className="staff-lead">{customerName(order)} · Ruta {routeOf(order)} · {orderStatuses[order.status]}</p></div>
        <button className="staff-button is-light" type="button" onClick={() => setShowHistory(true)}>Historial</button>
        {onBack
          ? <button className="staff-button is-light" type="button" onClick={() => onBack(isPacked ? "packed" : "preparing")}>Volver a pedidos</button>
          : <Link className="staff-button is-light" href={`/admin/pedidos?estado=${isPacked ? "packed" : "preparing"}`}>Volver a pedidos</Link>}
      </div>
      {errorMessage && master === null && !(order.status === "preparing" && pending === 0) && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {isPacked && (
        <section className="staff-card" role="status">
          <h2>✓ Pedido empacado</h2>
          <p>{order.packages} {order.packages === 1 ? "hoja" : "hojas"} de embalaje, de «Paquete 1 de {order.packages}» a «Paquete {order.packages} de {order.packages}»{order.fragile_sheets > 0 && `, y ${order.fragile_sheets} de «Frágil»`}.</p>
          <button className="staff-button" type="button" onClick={() => staff.isOwner ? reprint() : setAskingCode(true)}>Reimprimir hojas</button>
        </section>
      )}
      {!isPacked && order.status !== "preparing" && <p className="staff-card">Este pedido está en «{orderStatuses[order.status]}». Para prepararlo, imprime antes su pre-factura en Pedidos.</p>}

      {order.status === "preparing" && (
        <section className="staff-card">
          <form className="scan-form" onSubmit={scan}>
            <label className="staff-field">Pasa el artículo por el lector, o escribe su código<input ref={inputRef} autoComplete="off" spellCheck={false} disabled={pending === 0} value={code} onChange={(event) => setCode(event.target.value)} /></label>
            <button className="staff-button is-light" type="submit" disabled={!code.trim()}>Marcar</button>
            <strong>{done} de {order.units}</strong>
          </form>
          <progress className="scan-progress" max={order.units} value={done} aria-label="Unidades comprobadas" />
          {result && <p className={`scan-result ${result.good ? "is-good" : "is-bad"}`} role={result.good ? "status" : "alert"}>{result.good ? "✓ " : "✕ "}{result.text}</p>}
          {pending > 0 && <button className="staff-button is-light master-open" type="button" onClick={() => { setErrorMessage(""); setMaster(""); }}>Empacar sin pasar los artículos</button>}
        </section>
      )}

      <section className="staff-card">
        <ul className="scan-items">
          {order.customer_order_items.map((item) => (
            <li key={item.variant_id} className={item.scanned === item.quantity ? "is-done" : result?.good && result.variant === item.variant_id ? "is-last" : undefined}>
              <span className="scan-mark" aria-hidden="true">{item.scanned === item.quantity ? "✓" : ""}</span>
              <span><ItemPhoto variantId={item.variant_id} name={itemName(item)} onClose={() => inputRef.current?.focus()}>{itemName(item)}</ItemPhoto><small>{item.inventory_variants?.barcode}</small></span>
              <strong>{item.scanned} / {item.quantity}</strong>
            </li>
          ))}
        </ul>
      </section>

      {order.status === "preparing" && pending > 0 && master !== null && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="master-title" onSubmit={(event) => { event.preventDefault(); void completeWithMaster(master); }}>
            <h2 id="master-title">Empacar sin pasar los artículos</h2>
            <p>{pending === 1 ? "Falta 1 unidad" : `Faltan ${pending} unidades`} por pasar. Revisa a mano que todo esté en el paquete.</p>
            {!staff.isOwner && <>
              <MasterCodeField autoFocus busy={busy} value={master} onChange={setMaster} onRead={(read) => void completeWithMaster(read)} />
              <p>Lo tiene el administrador principal. Vale solo para este pedido.</p>
            </>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="submit" autoFocus={staff.isOwner} disabled={busy || (!master && !staff.isOwner)}>{busy ? "Comprobando…" : "Continuar"}</button><button className="staff-button is-light" type="button" onClick={() => { setMaster(null); setErrorMessage(""); }}>Volver</button></div>
          </form>
        </div>
      )}
      {order.status === "preparing" && pending === 0 && (
        <div className="staff-dialog">
          {sure ? (
            <form role="alertdialog" aria-modal="true" aria-labelledby="sure-title" aria-describedby="sure-sheets" onSubmit={pack}>
              <h2 id="sure-title">¿De verdad quieres imprimir tantas hojas?</h2>
              <ul id="sure-sheets" className="sure-sheets">
                <li className={Number(packages) > sheetsWithoutAsking ? "is-many" : undefined}><strong>{packages}</strong>{Number(packages) === 1 ? "hoja de embalaje" : "hojas de embalaje"}</li>
                {isFragile && <li className={Number(fragile) > sheetsWithoutAsking ? "is-many" : undefined}><strong>{fragile}</strong>{Number(fragile) === 1 ? "hoja de «Frágil»" : "hojas de «Frágil»"}</li>}
              </ul>
              <div className="staff-form-buttons"><button className="staff-button is-light" type="button" autoFocus onClick={() => setSure(false)}>No, corregir</button><button className="staff-button" type="submit">Sí, imprimir</button></div>
            </form>
          ) : <form role="dialog" aria-modal="true" aria-labelledby="pack-title" onSubmit={pack}>
            <h2 id="pack-title">✓ Pedido completo</h2>
            <label className="staff-field">¿Cuántas bolsas o paquetes se prepararon?<input autoFocus required type="number" inputMode="numeric" min={1} max={200} step={1} value={packages} onChange={(event) => setPackages(event.target.value)} /></label>
            <p>Se imprime una hoja de embalaje por cada paquete, cada una con su propio código de barra.</p>
            <label className="staff-check"><input type="checkbox" checked={isFragile} onChange={(event) => { setIsFragile(event.target.checked); if (event.target.checked && !fragile) setFragile(packages || "1"); }} />Lleva artículos frágiles</label>
            {isFragile && <label className="staff-field">¿Cuántas hojas de «Frágil» necesitas?<input required type="number" inputMode="numeric" min={1} max={200} step={1} value={fragile} onChange={(event) => setFragile(event.target.value)} /></label>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Imprimir hojas de embalaje"}</button>
          </form>}
        </div>
      )}
      {showHistory && <OrderHistory order={order} onClose={() => setShowHistory(false)} />}
      {askingCode && <ReprintCode orders={[order]} onClose={() => setAskingCode(false)} onAllowed={reprint} />}
      {printing && <PackageJob orders={[order]} onDone={() => { setPrinting(false); if (leaving) router.push("/admin/pedidos?estado=collecting"); }} />}
    </>
  );
}
