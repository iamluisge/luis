"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import AssignOrders from "@/components/assign-orders";
import BarcodeCamera from "@/components/barcode-camera";
import ProofPhoto from "@/components/proof-photo";
import SignaturePad from "@/components/signature-pad";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { codeOf } from "@/lib/barcode-reader";
import { beep } from "@/lib/beep";
import { orderStatuses, shortDate, type OrderStatus } from "@/lib/orders";
import { uploadProof } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Driver = { id: string; name: string; orders: number };
type DispatchOrder = { id: string; number: number; status: OrderStatus; units: number; customer: string; place: string | null; route: string; packages: { position: number; barcode: string; scanned: boolean }[] };
type Dispatch = { id: string; number: number; driver_name: string; orders: { number: number; customer: string; packages: number }[]; signature: string | null; terms: string | null; created_at: string; created_by_name: string | null };
type Report = { orders: DispatchOrder[]; dispatches: Dispatch[] };

const scanErrors: Record<string, string> = {
  PACKAGE_NOT_FOUND: "Ese código no es de un paquete.",
  ALREADY_SCANNED: "Ese paquete ya lo pasaste.",
  WRONG_STATUS: "Ese paquete ya se entregó o su pedido cambió.",
};
const missingOf = (order: DispatchOrder) => order.packages.filter((item) => !item.scanned);
const isComplete = (order: DispatchOrder) => order.status === "packed" && order.packages.length > 0 && missingOf(order).length === 0;
const plural = (count: number, one: string, many: string) => `${count} ${count === 1 ? one : many}`;

/** El mismo texto queda guardado con la firma ("close_dispatch"). */
const terms = "Recibí todos los pedidos de esta lista y yo mismo validé sus paquetes uno por uno. Desde este momento soy el responsable de ellos: la tienda no se hace responsable si pierdo un paquete que ya me fue entregado.";

/** Administración asigna los pedidos; el delivery valida cada paquete y firma que los recibió. */
export default function AdminDispatch() {
  const staff = useStaff();
  const router = useRouter();
  const own = staff.role === "delivery";
  const supabase = getSupabaseBrowserClient();
  const [drivers, setDrivers] = useState<Driver[] | null>(null);
  const [driver, setDriver] = useState(own ? staff.id : "");
  const [report, setReport] = useState<Report | null>(null);
  const [code, setCode] = useState("");
  const [result, setResult] = useState<{ good: boolean; text: string; order?: string } | null>(null);
  const [signing, setSigning] = useState(false);
  const [signature, setSignature] = useState<File | null>(null);
  const [seen, setSeen] = useState<Dispatch | null>(null);
  const [camera, setCamera] = useState(false);
  /** Pulsó "Verificar": se le dice qué falta, y la lista se va acortando si sigue pasando paquetes. */
  const [verified, setVerified] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<AudioContext | null>(null);
  // El lector puede ir más rápido que la conexión: las lecturas se atienden en orden.
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const lastRequest = useRef(0);
  const canUse = own || staff.role === "admin";

  const loadDrivers = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("dispatch_drivers");
    if (error) {
      reportBackground("No se pudieron cargar los delivery.", error);
      setErrorMessage("No se pudieron cargar los delivery. Recarga la página.");
    } else setDrivers(data as Driver[]);
  }, [supabase]);

  const load = useCallback(async () => {
    if (!supabase || !driver) return;
    const request = ++lastRequest.current;
    const { data, error } = await supabase.rpc("dispatch_report", { p_driver: driver });
    if (request !== lastRequest.current) return;
    if (error) {
      reportBackground("No se pudieron cargar los pedidos del delivery.", error);
      setErrorMessage("No se pudieron cargar los pedidos. Recarga la página.");
    } else setReport(data as Report);
  }, [driver, supabase]);

  useEffect(() => { if (canUse && !own) void loadDrivers(); }, [canUse, loadDrivers, own]);
  useEffect(() => { if (canUse) void load(); }, [canUse, load]);
  // Espera su turno detrás de los paquetes que se están pasando.
  useLive(["orders", "deliveries"], () => {
    queueRef.current = queueRef.current.then(load);
    if (!own) void loadDrivers();
  }, { on: canUse && !busy });
  useEffect(() => {
    // En el teléfono abriría el teclado.
    if (report && !signing && !camera && window.matchMedia("(pointer: fine)").matches) inputRef.current?.focus();
  }, [camera, report, signing]);

  // Al pasar el último paquete sale la firma sola.
  const readyToSign = own && (report?.orders.some((order) => order.status === "packed") ?? false) && report!.orders.every((order) => order.status !== "packed" || isComplete(order));
  useEffect(() => {
    if (!readyToSign) return;
    setCamera(false);
    setSignature(null);
    setErrorMessage("");
    setSigning(true);
  }, [readyToSign]);

  // Abrió el QR de un paquete con la cámara del teléfono: se valida solo.
  const linked = useRef(false);
  const readRef = useRef<(text: string) => void>(() => {});
  useEffect(() => {
    if (linked.current || !report) return;
    const code = new URLSearchParams(window.location.search).get("paquete");
    if (!code) return;
    linked.current = true;
    window.history.replaceState(null, "", "/admin/despacho");
    readRef.current(code);
  }, [report]);
  useEffect(() => {
    if (!own && new URLSearchParams(window.location.search).has("paquete")) setNotice("Este código lo valida el delivery desde su teléfono, con su propia cuenta.");
  }, [own]);

  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  const name = own ? staff.name : drivers?.find((item) => item.id === driver)?.name ?? "";
  const packed = report?.orders.filter((order) => order.status === "packed") ?? [];
  const waiting = report?.orders.filter((order) => order.status !== "packed") ?? [];
  const complete = packed.filter(isComplete);
  const total = packed.reduce((sum, order) => sum + order.packages.length, 0);
  const missing = packed.reduce((sum, order) => sum + missingOf(order).length, 0);
  /** No falta ni un paquete: ya puede firmar. */
  const everything = packed.length > 0 && complete.length === packed.length;
  // Lo que falta va primero; lo completo, al final.
  const sorted = [...packed].sort((first, second) => Number(isComplete(first)) - Number(isComplete(second)));

  function read(text: string) {
    const barcode = codeOf(text);
    if (!supabase || !barcode) return;
    audioRef.current ??= new AudioContext();
    const audio = audioRef.current;
    queueRef.current = queueRef.current.then(async () => {
      const { data, error } = await supabase.rpc("scan_package", { p_driver: driver, p_barcode: barcode });
      beep(audio, !error);
      if (error) {
        const known = Object.keys(scanErrors).find((key) => error.message.includes(key));
        if (error.message.includes("OTHER_DRIVER")) return setResult({ good: false, text: `Ese pedido no va: no te lo asignaron. ${error.details ?? ""}` });
        if (!known) console.error("No se pudo registrar el paquete.", error);
        return setResult({ good: false, text: `${known ? scanErrors[known] : "No se pudo registrar. Pásalo otra vez."} (${barcode})` });
      }
      const answer = data as { order_id: string; number: number; position: number };
      setReport((current) => current && { ...current, orders: current.orders.map((order) => order.id === answer.order_id ? { ...order, packages: order.packages.map((item) => item.position === answer.position ? { ...item, scanned: true } : item) } : order) });
      const order = report?.orders.find((item) => item.id === answer.order_id);
      setResult({ good: true, text: `Correcto: pedido ${answer.number}${order && !own ? ` de ${order.customer}` : ""}, paquete ${answer.position}${order ? ` de ${order.packages.length}` : ""}`, order: answer.order_id });
    });
  }

  readRef.current = read;

  function scan(event: FormEvent) {
    event.preventDefault();
    setCode("");
    read(code.trim());
  }

  async function assigned(count: number) {
    setNotice(`${plural(count, "pedido asignado", "pedidos asignados")} a ${name}. Le salen en «Recibir pedidos»: ahí los valida uno por uno y firma.`);
    setVerified(false);
    window.dispatchEvent(new Event("winkel-orders"));
    await Promise.all([load(), loadDrivers()]);
  }

  async function remove(order: DispatchOrder) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("assign_orders", { p_orders: [order.id], p_driver: null });
    setBusy(false);
    if (error) {
      console.error("No se pudo quitar el pedido.", error);
      return setErrorMessage("No se pudo quitar el pedido. Inténtalo otra vez.");
    }
    setNotice(`El pedido ${order.number} ya no es de ${name}.`);
    await Promise.all([load(), loadDrivers()]);
  }

  async function close() {
    if (!supabase || !signature) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const { data, error } = await supabase.rpc("close_dispatch", { p_driver: driver, p_orders: complete.map((order) => order.id), p_signature: await uploadProof(signature) });
      if (error) {
        console.error("No se pudo cerrar la entrega al delivery.", error);
        return setErrorMessage(error.message.includes("PHOTO_REQUIRED") ? "Falta la firma. Fírmala otra vez." : "Algún pedido cambió o te asignaron otro. Pulsa Volver y Actualizar.");
      }
      setSigning(false);
      setSignature(null);
      setResult(null);
      setVerified(false);
      setNotice(`Firmado: recibiste ${plural(complete.length, "pedido", "pedidos")} (recibo N.º ${data}). Ya los puedes entregar.`);
      window.dispatchEvent(new Event("winkel-orders"));
      await load();
      // Firmados, ya puede ver a los clientes: se va directo a sus entregas.
      router.push("/admin/entregas");
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo guardar la firma. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <>
      <div className="staff-heading"><h1>{own ? "Recibir pedidos" : "Asignar pedidos al delivery"}</h1>{driver && <button className="staff-button is-light" type="button" onClick={() => void load()}>Actualizar</button>}</div>
      {notice && <p className="staff-card" role="status">✓ {notice}{own && report?.orders.length === 0 && <> <Link href="/admin/entregas">Ir a Mis entregas</Link></>}</p>}
      {errorMessage && !signing && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        {own ? <p>Valida cada paquete antes de llevártelo. Cuando no falte ninguno, firmas que los recibiste.</p> : <label className="staff-field">Delivery<select value={driver} onChange={(event) => { setReport(null); setResult(null); setCamera(false); setVerified(false); setNotice(""); setErrorMessage(""); setDriver(event.target.value); }}><option value="" disabled>Elige el delivery</option>{drivers?.map((item) => <option key={item.id} value={item.id}>{item.name} · {plural(item.orders, "pedido", "pedidos")}</option>)}</select></label>}
        {drivers?.length === 0 && <p>No hay empleados con el puesto de delivery.</p>}
        {report && report.orders.length === 0 && <p>{own ? "No tienes pedidos por recibir." : `${name} no tiene pedidos por recibir.${staff.role === "admin" ? " Elígelos aquí abajo." : ""}`}</p>}
        {own && report && packed.length > 0 && (
          <>
            {!camera && missing > 0 && <button className="staff-button scan-camera" type="button" onClick={() => { audioRef.current ??= new AudioContext(); setResult(null); setCamera(true); }}>Escanear con la cámara</button>}
            {camera && <BarcodeCamera onCode={read} result={result} onClose={() => setCamera(false)} />}
            <form className="scan-form" onSubmit={scan}>
              <label className="staff-field">O pasa el código por el lector<input ref={inputRef} autoComplete="off" spellCheck={false} disabled={missing === 0} value={code} onChange={(event) => setCode(event.target.value)} /></label>
              <button className="staff-button is-light" type="submit" disabled={!code.trim()}>Marcar</button>
              <strong>{total - missing} de {total}</strong>
            </form>
            <progress className="scan-progress" max={total} value={total - missing} aria-label="Paquetes entregados" />
            {result && !camera && <p className={`scan-result ${result.good ? "is-good" : "is-bad"}`} role={result.good ? "status" : "alert"}>{result.good ? "✓ " : "✕ "}{result.text}</p>}
            <button className="staff-button is-light" type="button" onClick={() => setVerified(true)}>Verificar si falta alguno</button>
            {everything && <button className="staff-button" type="button" onClick={() => { setErrorMessage(""); setSignature(null); setSigning(true); }}>Firmar que los recibí</button>}
            {verified && (missing === 0 ? <p className="voucher-good" role="status">✓ Se validaron todos: {plural(packed.length, "pedido", "pedidos")}, {plural(total, "paquete", "paquetes")}.</p> : (
              <div className="voucher-warning" role="alert">
                <strong>{missing === 1 ? "Falta 1 paquete" : `Faltan ${missing} paquetes`} por pasar:</strong>
                <ul>{packed.filter((order) => missingOf(order).length > 0).map((order) => {
                  const left = missingOf(order);
                  const passed = order.packages.length - left.length;
                  return <li key={order.id}><strong>N.º {order.number} · {order.route}:</strong> {passed === 0 ? (order.packages.length === 1 ? "no has pasado su paquete" : `no has pasado ninguno de sus ${order.packages.length} paquetes`) : `tiene ${order.packages.length} paquetes y pasaste ${passed}. ${left.length === 1 ? "Falta el paquete" : "Faltan los paquetes"} ${left.map((item) => item.position).join(", ")}`}.</li>;
                })}</ul>
              </div>
            ))}
            {missing > 0 && <p>¿No te dieron un paquete? Avisa a administración para que quite ese pedido: solo se firma cuando están todos.</p>}
          </>
        )}
      </section>

      {report && staff.role === "admin" && <AssignOrders key={driver} driver={driver} name={name} onAssigned={assigned} />}

      {own && report && report.orders.length > 0 && (
        <section className="staff-card">
          <header className="dispatch-summary">
            <h2>{everything ? `✓ Todo validado: ${plural(complete.length, "pedido", "pedidos")}` : `Tienes ${plural(report.orders.length, "pedido asignado", "pedidos asignados")}`}</h2>
            <p>{everything ? "Fírmalos para ver los datos de los clientes." : "Los datos de los clientes salen cuando los valides todos y firmes."}</p>
            {waiting.length > 0 && <p className="voucher-warning">{plural(waiting.length, "pedido todavía sin empacar", "pedidos todavía sin empacar")}: no {waiting.length === 1 ? "cuenta" : "cuentan"} para la firma.</p>}
          </header>
          <ul className="scan-items">
            {[...new Set(report.orders.map((order) => order.route))].map((route) => {
              const group = packed.filter((order) => order.route === route);
              const all = report.orders.filter((order) => order.route === route).length;
              const done = group.length === all && group.every(isComplete);
              const sheets = group.reduce((sum, order) => sum + order.packages.length, 0);
              return <li key={route} className={done ? "is-done" : undefined}><span className="scan-mark" aria-hidden="true">{done ? "✓" : ""}</span><span><strong>{route}</strong><small>{plural(all, "pedido", "pedidos")}</small></span><strong>{sheets - group.reduce((sum, order) => sum + missingOf(order).length, 0)} / {sheets}</strong></li>;
            })}
          </ul>
        </section>
      )}

      {!own && report && report.orders.length > 0 && (
        <section className="staff-card">
          <header className="dispatch-summary">
            <h2>{everything ? `✓ Todo validado: ${plural(complete.length, "pedido", "pedidos")}. Falta su firma` : `${complete.length} de ${packed.length} pedidos validados por ${name}`}</h2>
            {missing > 0 && <p>{plural(missing, "paquete por validar", "paquetes por validar")}.</p>}
            {waiting.length > 0 && <p className="voucher-warning">{plural(waiting.length, "pedido todavía sin empacar", "pedidos todavía sin empacar")}: no {waiting.length === 1 ? "cuenta" : "cuentan"} para la firma.</p>}
          </header>
          <ul className="scan-items">
            {sorted.map((order) => {
              const left = missingOf(order);
              const done = isComplete(order);
              return (
                <li key={order.id} className={done ? "is-done" : result?.order === order.id ? "is-last" : undefined}>
                  <span className="scan-mark" aria-hidden="true">{done ? "✓" : ""}</span>
                  <span><strong>N.º {order.number} · {order.customer}</strong><small>{order.route}{order.place && ` · ${order.place}`}</small>{!done && <small className="order-due">Falta: {left.map((item) => `paquete ${item.position}`).join(", ")}</small>}</span>
                  <span className="scan-count"><strong>{order.packages.length - left.length} / {order.packages.length}</strong>{staff.role === "admin" && <button className="staff-button is-light" type="button" disabled={busy} aria-label={`Quitarle a ${name} el pedido ${order.number}`} onClick={() => void remove(order)}>Quitar</button>}</span>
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
          <h2>{own ? "Lo que ya firmaste" : `Lo que ya firmó ${name}`}</h2>
          {report.dispatches.map((dispatch) => (
            <details className="settlement-past" key={dispatch.id}>
              <summary><strong>N.º {dispatch.number}</strong><span>{shortDate(dispatch.created_at)}</span><span>{plural(dispatch.orders.length, "pedido", "pedidos")} · {plural(dispatch.orders.reduce((sum, order) => sum + order.packages, 0), "paquete", "paquetes")}</span></summary>
              <p>{dispatch.terms ? `Validado y firmado por ${dispatch.driver_name}.` : `Se los entregó ${dispatch.created_by_name}.`} {dispatch.signature && <button className="staff-button is-light" type="button" onClick={() => setSeen(dispatch)}>Ver la firma</button>}</p>
              <ul className="staff-list">{dispatch.orders.map((order) => <li key={order.number}><span>N.º {order.number} · {order.customer}</span><span>{plural(order.packages, "paquete", "paquetes")}</span></li>)}</ul>
            </details>
          ))}
        </section>
      )}

      {signing && (
        <div className="staff-dialog">
          <div role="dialog" aria-modal="true" aria-labelledby="dispatch-title">
            <h2 id="dispatch-title">✓ Validaste {plural(complete.length, "pedido", "pedidos")}. Ahora firma</h2>
            <p className="dispatch-terms">{terms}</p>
            <details><summary>Ver la lista: {plural(complete.length, "pedido", "pedidos")}, {plural(complete.reduce((sum, order) => sum + order.packages.length, 0), "paquete", "paquetes")}</summary><ul className="staff-list">{complete.map((order) => <li key={order.id}><span>N.º {order.number} · {order.route}</span><span>{plural(order.packages.length, "paquete", "paquetes")}</span></li>)}</ul></details>
            <SignaturePad label={`Tu firma, ${name}`} onChange={setSignature} />
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy || !signature} onClick={() => void close()}>{busy ? "Guardando…" : "Acepto y firmo"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setSigning(false); setErrorMessage(""); }}>Volver</button></div>
          </div>
        </div>
      )}
      {seen?.signature && (
        <div className="staff-dialog"><div role="dialog" aria-modal="true" aria-labelledby="signed-title"><h2 id="signed-title">Despacho N.º {seen.number}</h2><p>{seen.driver_name} · {shortDate(seen.created_at)}</p>{seen.terms && <p className="dispatch-terms">{seen.terms}</p>}<ProofPhoto path={seen.signature} alt={`Firma de ${seen.driver_name}`} /><button className="staff-button is-light" type="button" autoFocus onClick={() => setSeen(null)}>Cerrar</button></div></div>
      )}
    </>
  );
}
