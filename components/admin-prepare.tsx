"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import ItemPhoto from "@/components/item-photo";
import MasterCodeField from "@/components/master-code-field";
import OrderHistory, { logPrint } from "@/components/order-history";
import { PackageSheets, PrintJob } from "@/components/print";
import { beep } from "@/lib/beep";
import { masterCodeErrors, masterCodeMissing, type MasterCodeResult } from "@/lib/master-code";
import { customerName, itemName, orderColumns, orderStatuses, routeOf, type Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const scanErrors: Record<string, string> = {
  NOT_IN_ORDER: "Ese artículo no va en este pedido.",
  ALREADY_COMPLETE: "Ya pasaste todas las unidades de ese artículo. Esta sobra.",
  WRONG_STATUS: "Este pedido ya no se está preparando. Recarga la página.",
};

export default function AdminPrepare({ id }: { id: string }) {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [order, setOrder] = useState<Order | null>(null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ good: boolean; text: string; variant?: string } | null>(null);
  const [packages, setPackages] = useState("");
  const [fragile, setFragile] = useState("");
  const [isFragile, setIsFragile] = useState(false);
  /** El código máster, mientras se escribe; nulo si no se está usando. */
  const [master, setMaster] = useState<string | null>(null);
  const [printing, setPrinting] = useState(false);
  const [showHistory, setShowHistory] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  // El lector puede ir más rápido que la conexión: las lecturas se atienden en orden.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const canUse = staff.role === "admin" || staff.role === "packer";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("customer_orders").select(orderColumns).eq("id", id).maybeSingle<Order>();
    if (error || !data) {
      if (error) console.error("No se pudo cargar el pedido.", error);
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
    setOrder(data);
  }, [id, supabase]);

  useEffect(() => {
    if (canUse) void load();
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
    queueRef.current = queueRef.current.then(async () => {
      const { data, error } = await supabase.rpc("scan_order_item", { p_order: id, p_barcode: barcode });
      beep(audio, !error);
      if (error) {
        const known = Object.keys(scanErrors).find((name) => error.message.includes(name));
        if (!known) console.error("No se pudo registrar la lectura.", error);
        // Si pasó aquí el código máster, no se escribe en la pantalla.
        if (known === "NOT_IN_ORDER" && /^\d{6,10}$/.test(barcode)) return setResult({ good: false, text: `${scanErrors[known]} Si es el código máster, pulsa primero «Empacar sin pasar los artículos».` });
        setResult({ good: false, text: `${known ? scanErrors[known] : "No se pudo registrar. Pásalo otra vez."} (${barcode})` });
        return;
      }
      const { variant_id: variant, scanned } = data as { variant_id: string; scanned: number };
      setResult({ good: true, text: "Correcto", variant });
      setOrder((current) => current && {
        ...current,
        customer_order_items: current.customer_order_items.map((item) => item.variant_id === variant ? { ...item, scanned } : item),
      });
    });
  }

  // Da por pasados todos los artículos y sigue con las hojas de embalaje, como siempre.
  async function completeWithMaster(masterCode: string) {
    if (!supabase || !masterCode || busy) return;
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
      return setErrorMessage(masterCodeErrors[answer]);
    }
    setMaster(null);
    setResult(null);
    await load();
  }

  async function pack(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("pack_order", { p_order: id, p_packages: Number(packages), p_fragile: isFragile ? Number(fragile) : 0 });
    setBusy(false);
    if (error) {
      console.error("No se pudo empacar el pedido.", error);
      setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
      return;
    }
    // Hacen falta los códigos de los paquetes para imprimir las hojas.
    await load();
    void logPrint([{ id }], "package");
    setPrinting(true);
    window.dispatchEvent(new Event("winkel-orders"));
  }

  const done = order.units - pending;
  const isPacked = order.status === "packed";
  return (
    <>
      <div className="staff-heading">
        <div><h1>Pedido N.º {order.number}</h1><p className="staff-lead">{customerName(order)} · Ruta {routeOf(order)} · {orderStatuses[order.status]}</p></div>
        <button className="staff-button is-light" type="button" onClick={() => setShowHistory(true)}>Historial</button>
        <Link className="staff-button is-light" href={`/admin/pedidos?estado=${isPacked ? "packed" : "preparing"}`}>Volver a pedidos</Link>
      </div>

      {isPacked && (
        <section className="staff-card" role="status">
          <h2>✓ Pedido empacado</h2>
          <p>{order.packages} {order.packages === 1 ? "hoja" : "hojas"} de embalaje, de «Paquete 1 de {order.packages}» a «Paquete {order.packages} de {order.packages}»{order.fragile_sheets > 0 && `, y ${order.fragile_sheets} de «Frágil»`}.</p>
          <button className="staff-button" type="button" disabled={printing} onClick={() => { void logPrint([{ id }], "package"); setPrinting(true); }}>Reimprimir hojas</button>
        </section>
      )}
      {!isPacked && order.status !== "preparing" && <p className="staff-card">Este pedido está en «{orderStatuses[order.status]}». Para prepararlo, imprime antes su conduce en Pedidos.</p>}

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
            <MasterCodeField autoFocus busy={busy} value={master} onChange={setMaster} onRead={(read) => void completeWithMaster(read)} />
            <p>Lo tiene el administrador principal. Vale solo para este pedido.</p>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || !master}>{busy ? "Comprobando…" : "Continuar"}</button><button className="staff-button is-light" type="button" onClick={() => { setMaster(null); setErrorMessage(""); }}>Volver</button></div>
          </form>
        </div>
      )}
      {order.status === "preparing" && pending === 0 && (
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="pack-title" onSubmit={pack}>
            <h2 id="pack-title">✓ Pedido completo</h2>
            <label className="staff-field">¿Cuántas bolsas o paquetes se prepararon?<input autoFocus required type="number" inputMode="numeric" min={1} max={200} step={1} value={packages} onChange={(event) => setPackages(event.target.value)} /></label>
            <p>Se imprime una hoja de embalaje por cada paquete, cada una con su propio código de barra.</p>
            <label className="staff-check"><input type="checkbox" checked={isFragile} onChange={(event) => { setIsFragile(event.target.checked); if (event.target.checked && !fragile) setFragile(packages || "1"); }} />Lleva artículos frágiles</label>
            {isFragile && <label className="staff-field">¿Cuántas hojas de «Frágil» necesitas?<input required type="number" inputMode="numeric" min={1} max={200} step={1} value={fragile} onChange={(event) => setFragile(event.target.value)} /></label>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Imprimir hojas de embalaje"}</button>
          </form>
        </div>
      )}
      {showHistory && <OrderHistory order={order} onClose={() => setShowHistory(false)} />}
      {printing && <PrintJob kind="package" onDone={() => setPrinting(false)}><PackageSheets order={order} /></PrintJob>}
    </>
  );
}
