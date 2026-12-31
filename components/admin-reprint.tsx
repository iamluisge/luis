"use client";

import { useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { logPrint } from "@/components/order-history";
import { PackageJob, warmPrinter } from "@/components/print";
import ReprintCode from "@/components/reprint-code";
import { reportBackground } from "@/lib/background-error";
import { customerName, orderColumns, orderStatuses, routeOf, type Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Vuelve a sacar las hojas de un pedido ya empacado: se dañaron o la impresora no las lanzó. */
export default function AdminReprint() {
  const staff = useStaff();
  const [text, setText] = useState("");
  const [order, setOrder] = useState<Order | null>(null);
  const [skipped, setSkipped] = useState<number[]>([]);
  const [fragile, setFragile] = useState("0");
  const [printing, setPrinting] = useState(false);
  const [askingCode, setAskingCode] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  useEffect(warmPrinter, []);
  if (staff.role !== "admin" && staff.role !== "packer") return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  async function find(event: FormEvent) {
    event.preventDefault();
    const number = text.replace(/\D/g, "");
    if (!number || number.length > 12) return setErrorMessage("Escribe solo el número del pedido, por ejemplo 125.");
    setBusy(true);
    setErrorMessage("");
    setOrder(null);
    const { data, error } = await getSupabaseBrowserClient()!.from("customer_orders").select(orderColumns).eq("number", Number(number)).maybeSingle<Order>();
    setBusy(false);
    if (error) {
      reportBackground("No se pudo buscar el pedido.", error);
      return setErrorMessage("No se pudo buscar el pedido. Inténtalo otra vez.");
    }
    if (!data) return setErrorMessage(`No hay un pedido empacado con el número ${number}.`);
    if (data.order_packages.length === 0 || !["packed", "shipped"].includes(data.status)) return setErrorMessage(`El pedido ${number} está en «${orderStatuses[data.status]}». Solo se reimprimen las hojas de los pedidos empacados.`);
    setSkipped([]);
    setFragile(String(data.fragile_sheets));
    setOrder(data);
  }

  function print() {
    if (!order) return;
    setAskingCode(false);
    void logPrint([order], "package");
    setPrinting(true);
  }

  const sheets = order ? [...order.order_packages].sort((first, second) => first.position - second.position).map((item) => item.position) : [];
  const chosen = sheets.filter((position) => !skipped.includes(position));
  const total = chosen.length + (Number(fragile) || 0);
  return (
    <>
      <div className="staff-heading"><h1>Reimprimir hojas de embalaje</h1></div>
      <section className="staff-card">
        <form className="scan-form" onSubmit={(event) => void find(event)}>
          <label className="staff-field">Número del pedido<input ref={inputRef} autoFocus required inputMode="numeric" autoComplete="off" value={text} onChange={(event) => setText(event.target.value)} /></label>
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Buscando…" : "Buscar"}</button>
        </form>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      </section>
      {order && (
        <section className="staff-card">
          <h2>Pedido N.º {order.number} · {customerName(order)}</h2>
          <p>{routeOf(order)} · {order.packages} {order.packages === 1 ? "paquete" : "paquetes"}</p>
          <fieldset className="reprint-sheets"><legend>¿Cuáles hojas necesitas?</legend>
            {sheets.map((position) => <label className="staff-check" key={position}><input type="checkbox" checked={!skipped.includes(position)} onChange={() => setSkipped((current) => current.includes(position) ? current.filter((item) => item !== position) : [...current, position])} />Paquete {position} de {order.packages}</label>)}
          </fieldset>
          <label className="staff-field">Hojas de «Frágil»<input type="number" inputMode="numeric" min={0} max={200} step={1} value={fragile} onChange={(event) => setFragile(event.target.value)} /></label>
          <p>Las hojas llevan los mismos códigos de barra de antes: siguen sirviendo para entregar al delivery.</p>
          <button className="staff-button" type="button" disabled={total === 0} onClick={() => staff.role === "admin" ? print() : setAskingCode(true)}>Imprimir {total} {total === 1 ? "hoja" : "hojas"}</button>
        </section>
      )}
      {order && askingCode && <ReprintCode orders={[order]} onClose={() => setAskingCode(false)} onAllowed={print} />}
      {order && printing && <PackageJob orders={[order]} positions={chosen} fragile={Number(fragile) || 0} onDone={() => { setPrinting(false); inputRef.current?.select(); }} />}
    </>
  );
}
