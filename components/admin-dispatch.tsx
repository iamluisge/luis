"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import ProofPhoto from "@/components/proof-photo";
import SignaturePad from "@/components/signature-pad";
import { beep } from "@/lib/beep";
import { orderStatuses, shortDate, type OrderStatus } from "@/lib/orders";
import { uploadProof } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Driver = { id: string; name: string; orders: number };
type DispatchOrder = { id: string; number: number; status: OrderStatus; units: number; customer: string; place: string | null; route: string; packages: { position: number; barcode: string; scanned: boolean }[] };
type Dispatch = { id: string; number: number; driver_name: string; orders: { number: number; customer: string; packages: number }[]; signature: string | null; created_at: string; created_by_name: string | null };
type Report = { orders: DispatchOrder[]; dispatches: Dispatch[] };

const scanErrors: Record<string, string> = {
  PACKAGE_NOT_FOUND: "Ese código no es de un paquete.",
  ALREADY_SCANNED: "Ese paquete ya lo pasaste.",
  WRONG_STATUS: "Ese paquete ya se entregó o su pedido cambió.",
};
const missingOf = (order: DispatchOrder) => order.packages.filter((item) => !item.scanned);
const isComplete = (order: DispatchOrder) => order.status === "packed" && order.packages.length > 0 && missingOf(order).length === 0;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

export default function AdminDispatch() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [drivers, setDrivers] = useState<Driver[] | null>(null);
  const [driver, setDriver] = useState("");
  const [report, setReport] = useState<Report | null>(null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ good: boolean; text: string; order?: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const [signature, setSignature] = useState<File | null>(null);
  const [seen, setSeen] = useState<Dispatch | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  // El lector puede ir más rápido que la conexión: las lecturas se atienden en orden.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const lastRequest = useRef(0);
  const canUse = staff.role === "admin" || staff.role === "packer";

  const loadDrivers = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("dispatch_drivers");
    if (error) {
      console.error("No se pudieron cargar los delivery.", error);
      setErrorMessage("No se pudieron cargar los delivery. Recarga la página.");
    } else setDrivers(data as Driver[]);
  }, [supabase]);

  const load = useCallback(async () => {
    if (!supabase || !driver) return;
    const request = ++lastRequest.current;
    const { data, error } = await supabase.rpc("dispatch_report", { p_driver: driver });
    if (request !== lastRequest.current) return;
    if (error) {
      console.error("No se pudieron cargar los pedidos del delivery.", error);
      setErrorMessage("No se pudieron cargar los pedidos. Recarga la página.");
    } else setReport(data as Report);
  }, [driver, supabase]);

  useEffect(() => { if (canUse) void loadDrivers(); }, [canUse, loadDrivers]);
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);
  useEffect(() => { if (report && !signing) inputRef.current?.focus(); }, [report, signing]);

  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  const name = drivers?.find((item) => item.id === driver)?.name ?? "";
  const packed = report?.orders.filter((order) => order.status === "packed") ?? [];
  const waiting = report?.orders.filter((order) => order.status !== "packed") ?? [];
  const complete = packed.filter(isComplete);
  const total = packed.reduce((sum, order) => sum + order.packages.length, 0);
  const missing = packed.reduce((sum, order) => sum + missingOf(order).length, 0);
  const everything = missing === 0 && waiting.length === 0;
  // Lo que falta va primero; lo completo, al final.
  const sorted = [...packed].sort((first, second) => Number(isComplete(first)) - Number(isComplete(second)));

  function scan(event: FormEvent) {
    event.preventDefault();
    const barcode = code.trim();
    setCode("");
    if (!supabase || !barcode) return;
    audioRef.current ??= new AudioContext();
    const audio = audioRef.current;
    queueRef.current = queueRef.current.then(async () => {
      const { data, error } = await supabase.rpc("scan_package", { p_driver: driver, p_barcode: barcode });
      beep(audio, !error);
      if (error) {
        const known = Object.keys(scanErrors).find((key) => error.message.includes(key));
        if (error.message.includes("OTHER_DRIVER")) return setResult({ good: false, text: `Ese paquete no es de ${name}. ${error.details ?? ""}` });
        if (!known) console.error("No se pudo registrar el paquete.", error);
        return setResult({ good: false, text: `${known ? scanErrors[known] : "No se pudo registrar. Pásalo otra vez."} (${barcode})` });
      }
      const read = data as { order_id: string; number: number; position: number };
      setReport((current) => current && { ...current, orders: current.orders.map((order) => order.id === read.order_id ? { ...order, packages: order.packages.map((item) => item.position === read.position ? { ...item, scanned: true } : item) } : order) });
      setResult({ good: true, text: `Pedido ${read.number}, paquete ${read.position}`, order: read.order_id });
    });
  }

  async function close() {
    if (!supabase || !signature) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const { data, error } = await supabase.rpc("close_dispatch", { p_driver: driver, p_orders: complete.map((order) => order.id), p_signature: await uploadProof(signature) });
      if (error) {
        console.error("No se pudo cerrar la entrega al delivery.", error);
        return setErrorMessage(error.message.includes("PHOTO_REQUIRED") ? "Falta la firma. Fírmala otra vez." : "Algún pedido cambió. Pulsa Volver y Actualizar.");
      }
      setSigning(false);
      setSignature(null);
      setResult(null);
      setNotice(`Despacho N.º ${data}: ${plural(complete.length, "pedido entregado", "pedidos entregados")} a ${name}, con su firma.`);
      window.dispatchEvent(new Event("winkel-orders"));
      await Promise.all([load(), loadDrivers()]);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo guardar la firma. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="staff-heading"><h1>Entregar al delivery</h1>{driver && <button className="staff-button is-light" type="button" onClick={() => void load()}>Actualizar</button>}</div>
      {notice && <p className="staff-card" role="status">✓ {notice}</p>}
      {errorMessage && !signing && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <label className="staff-field">Delivery<select value={driver} onChange={(event) => { setReport(null); setResult(null); setNotice(""); setErrorMessage(""); setDriver(event.target.value); }}><option value="" disabled>Elige a quién se los entregas</option>{drivers?.map((item) => <option key={item.id} value={item.id}>{item.name} · {plural(item.orders, "pedido", "pedidos")}</option>)}</select></label>
        {drivers?.length === 0 && <p>No hay empleados con el puesto de delivery.</p>}
        {report && report.orders.length === 0 && <p>{name} no tiene pedidos por recibir. Asígnaselos en <Link href="/admin/pedidos">Pedidos</Link>.</p>}
        {report && packed.length > 0 && (
          <>
            <form className="scan-form" onSubmit={scan}>
              <label className="staff-field">Pasa el código de cada paquete por el lector<input ref={inputRef} autoComplete="off" spellCheck={false} disabled={missing === 0} value={code} onChange={(event) => setCode(event.target.value)} /></label>
              <button className="staff-button is-light" type="submit" disabled={!code.trim()}>Marcar</button>
              <strong>{total - missing} de {total}</strong>
            </form>
            <progress className="scan-progress" max={total} value={total - missing} aria-label="Paquetes entregados" />
            {result && <p className={`scan-result ${result.good ? "is-good" : "is-bad"}`} role={result.good ? "status" : "alert"}>{result.good ? "✓ " : "✕ "}{result.text}</p>}
          </>
        )}
      </section>

      {report && report.orders.length > 0 && (
        <section className="staff-card">
          <header className="dispatch-summary">
            <h2>{everything ? `✓ Todo completo: ${plural(complete.length, "pedido", "pedidos")}` : `${complete.length} de ${report.orders.length} pedidos completos`}</h2>
            {!everything && <p className="voucher-warning">Falta: {[missing > 0 && plural(missing, "paquete por pasar", "paquetes por pasar"), waiting.length > 0 && plural(waiting.length, "pedido sin empacar", "pedidos sin empacar")].filter(Boolean).join(" y ")}.</p>}
            {complete.length > 0 && <button className={`staff-button${everything ? "" : " is-light"}`} type="button" onClick={() => { setErrorMessage(""); setSignature(null); setSigning(true); }}>{everything ? `Entregar todo a ${name}` : `Entregar solo ${plural(complete.length, "pedido completo", "pedidos completos")}`}</button>}
          </header>
          <ul className="scan-items">
            {sorted.map((order) => {
              const left = missingOf(order);
              const done = isComplete(order);
              return (
                <li key={order.id} className={done ? "is-done" : result?.order === order.id ? "is-last" : undefined}>
                  <span className="scan-mark" aria-hidden="true">{done ? "✓" : ""}</span>
                  <span><strong>N.º {order.number} · {order.customer}</strong><small>{order.route}{order.place && ` · ${order.place}`}</small>{!done && <small className="order-due">Falta: {left.map((item) => `paquete ${item.position}`).join(", ")}</small>}</span>
                  <strong>{order.packages.length - left.length} / {order.packages.length}</strong>
                </li>
              );
            })}
            {waiting.map((order) => (
              <li key={order.id}><span className="scan-mark" aria-hidden="true" /><span><strong>N.º {order.number} · {order.customer}</strong><small>{order.route}{order.place && ` · ${order.place}`}</small><small className="order-due">Todavía sin empacar: {orderStatuses[order.status]}</small></span><strong>—</strong></li>
            ))}
          </ul>
        </section>
      )}

      {report && report.dispatches.length > 0 && (
        <section className="staff-card">
          <h2>Lo que ya firmó {name}</h2>
          {report.dispatches.map((dispatch) => (
            <details className="settlement-past" key={dispatch.id}>
              <summary><strong>N.º {dispatch.number}</strong><span>{shortDate(dispatch.created_at)}</span><span>{plural(dispatch.orders.length, "pedido", "pedidos")} · {plural(dispatch.orders.reduce((sum, order) => sum + order.packages, 0), "paquete", "paquetes")}</span></summary>
              <p>Se los entregó {dispatch.created_by_name}. {dispatch.signature && <button className="staff-button is-light" type="button" onClick={() => setSeen(dispatch)}>Ver la firma</button>}</p>
              <ul className="staff-list">{dispatch.orders.map((order) => <li key={order.number}><span>N.º {order.number} · {order.customer}</span><span>{plural(order.packages, "paquete", "paquetes")}</span></li>)}</ul>
            </details>
          ))}
        </section>
      )}

      {signing && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="dispatch-title">
            <h2 id="dispatch-title">{name} recibe {plural(complete.length, "pedido", "pedidos")}</h2>
            <p>«Recibí completos {plural(complete.length, "pedido", "pedidos")}, en {plural(complete.reduce((sum, order) => sum + order.packages.length, 0), "paquete", "paquetes")}».</p>
            <details><summary>Ver la lista</summary><ul className="staff-list">{complete.map((order) => <li key={order.id}><span>N.º {order.number} · {order.customer}</span><span>{plural(order.packages.length, "paquete", "paquetes")}</span></li>)}</ul></details>
            <SignaturePad label={`Firma de ${name}`} onChange={setSignature} />
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy || !signature} onClick={() => void close()}>{busy ? "Guardando…" : "Firmado: despachar"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setSigning(false); setErrorMessage(""); }}>Volver</button></div>
          </div>
        </div>
      )}
      {seen?.signature && (
        <div className="staff-dialog"><div role="dialog" aria-modal="true" aria-labelledby="signed-title"><h2 id="signed-title">Despacho N.º {seen.number}</h2><p>{seen.driver_name} · {shortDate(seen.created_at)}</p><ProofPhoto path={seen.signature} alt={`Firma de ${seen.driver_name}`} /><button className="staff-button is-light" type="button" autoFocus onClick={() => setSeen(null)}>Cerrar</button></div></div>
      )}
    </>
  );
}
