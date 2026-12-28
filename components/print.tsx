"use client";

import Link from "next/link";
import FragileSheet from "@/components/fragile-sheet";
import { useEffect, useRef, useState, type ReactNode } from "react";
import Barcode, { ProductBarcode, QrCode } from "@/components/barcode";
import { packageLink } from "@/lib/barcode-reader";
import { printDirect, type PageSize, type PrintProblem } from "@/lib/direct-print";
import { formatPhone } from "@/lib/dominican-republic";
import { staffWhatsapps } from "@/lib/staff-whatsapps";
import { addressOf, chargesText, clockTime, customerName, dueOf, invoiceName, isTemporary, itemName, money, paymentText, plainDate, routeOf, sellerOf, type Order } from "@/lib/orders";

export const papers = {
  "80mm": { label: "Recibo térmico de 80 mm", page: "auto", width: "72mm", margin: "0", size: { width: 72, padding: 0, dpi: 203 } },
  "58mm": { label: "Recibo térmico de 58 mm", page: "auto", width: "48mm", margin: "0", size: { width: 48, padding: 0, dpi: 203 } },
  letter: { label: "Hoja carta", page: "letter", width: "100%", margin: "10mm", size: { width: 215.9, height: 279.4, padding: 10, dpi: 300 } },
  label4x6: { label: "Etiqueta de 4 × 6 pulgadas", page: "4in 6in", width: "100%", margin: "3mm", size: { width: 101.6, height: 152.4, padding: 3, dpi: 203 } },
  label2x1: { label: "Etiqueta de 2 × 1.2 pulgadas", page: "2in 1.2in", width: "100%", margin: "1mm", size: { width: 50.8, height: 30.48, padding: 1, dpi: 203 } },
} as const satisfies Record<string, { label: string; page: string; width: string; margin: string; size: PageSize }>;
export type Paper = keyof typeof papers;

export const printKinds = {
  slip: { label: "Facturas y recibos", key: "winkel-printer-paper", paper: "80mm", papers: ["80mm", "58mm", "letter"] },
  package: { label: "Hojas de embalaje", key: "winkel-package-paper", paper: "label4x6", papers: ["label4x6", "letter"] },
  barcode: { label: "Etiquetas de código de barra", key: "winkel-barcode-paper", paper: "label2x1", papers: ["label2x1", "80mm", "58mm"] },
} as const satisfies Record<string, { label: string; key: string; paper: Paper; papers: readonly Paper[] }>;
export type PrintKind = keyof typeof printKinds;

export function savedPaper(kind: PrintKind): Paper {
  const saved = window.localStorage.getItem(printKinds[kind].key);
  return printKinds[kind].papers.find((paper) => paper === saved) ?? printKinds[kind].paper;
}

/** Una ventana de impresión que duró menos que esto no detuvo la página: todavía está abierta. */
const blockedMs = 700;
const imagesMs = 4000;

const problems: Record<PrintProblem, (printer: string) => string> = {
  OFFLINE: (printer) => `La impresora ${printer} está apagada o desconectada. Enciéndela y prueba otra vez.`,
  NOT_CHOSEN: () => "Falta elegir la impresora para esto. Se elige una sola vez.",
  FAILED: (printer) => `No se pudo imprimir en ${printer}. Revisa el papel y prueba otra vez.`,
};

// Se monta al pulsar imprimir: sale directo por la impresora elegida. Donde no está el programa, abre la ventana del navegador.
export function PrintJob({ kind, onDone, children }: { kind: PrintKind; onDone: () => void; children: ReactNode }) {
  const [paper, setPaper] = useState<Paper | null>(null);
  const [problem, setProblem] = useState<{ problem: PrintProblem; printer: string } | null>(null);
  const [attempt, setAttempt] = useState(0);
  const pagesRef = useRef<HTMLDivElement>(null);
  useEffect(() => setPaper(savedPaper(kind)), [kind]);
  useEffect(() => {
    if (!paper) return;
    const done = () => onDone();
    let active = true;
    // Una foto o un logo que no ha bajado saldría vacío en el papel.
    const images = Promise.all([...pagesRef.current!.querySelectorAll("img")].map((image) => image.decode().catch(() => {})));
    const ready = Promise.all([new Promise((next) => window.setTimeout(next, 100)), Promise.race([images, new Promise((next) => window.setTimeout(next, imagesMs))])]);
    void ready.then(() => active ? printDirect(kind, pagesRef.current!, papers[paper].size) : null).then((result) => {
      if (!active) return;
      if (result === null) return onDone();
      if (result !== "browser") return setProblem(result);
      const opened = Date.now();
      window.print();
      if (Date.now() - opened > blockedMs) return onDone();
      // Algunos navegadores siguen de largo con la ventana abierta. Si se quitara ahora, el papel saldría en blanco:
      // se queda hasta que se vuelva a tocar la página.
      for (const event of ["pointerdown", "keydown"]) window.addEventListener(event, done, true);
    });
    return () => {
      active = false;
      for (const event of ["pointerdown", "keydown"]) window.removeEventListener(event, done, true);
    };
    // Solo debe imprimir una vez, aunque la pantalla se actualice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [attempt, paper]);
  if (!paper) return null;
  const { page, width, margin } = papers[paper];
  return (
    <>
      <style>{`@media print { @page { size: ${page}; margin: ${margin}; } .print-job { width: ${width}; } }`}</style>
      <div ref={pagesRef} className={`staff-print print-job is-${paper}`}>{children}</div>
      {problem && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="print-problem">
            <h2 id="print-problem">No se imprimió</h2>
            <p>{problems[problem.problem](problem.printer)}</p>
            <div className="staff-form-buttons">
              {problem.problem === "NOT_CHOSEN" ? <Link className="staff-button" href="/admin/impresora" onClick={onDone}>Elegir impresora</Link> : <button className="staff-button" type="button" onClick={() => { setProblem(null); setAttempt((current) => current + 1); }}>Probar otra vez</button>}
              <button className="staff-button is-light" type="button" onClick={onDone}>Cerrar</button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}

export function BarcodeLabel({ name, option, children }: { name: string; option: string; children: ReactNode }) {
  return <article className="print-page is-barcode"><strong>{name}</strong><span>{option}</span>{children}</article>;
}

/** La etiqueta que se pega en el artículo: el logo, su nombre y su código, sin apretar. */
export function ProductLabel({ name, option, code }: { name: string; option: string; code: string }) {
  return (
    <article className="print-page is-product">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/winkel-logo.svg" alt="Winkel" />
      <strong>{name}</strong>
      {option && <span>{option}</span>}
      <ProductBarcode code={code} />
    </article>
  );
}

const storePhone = (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ?? "").replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

/** Mientras se prepara es la pre-factura, para paquetería: sin precios y con casillas. Ya facturado, es la factura. */
export function OrderSlip({ order }: { order: Order }) {
  const closed = order.invoice_number !== null;
  const date = (closed && order.collected_at) || order.confirmed_at || order.created_at;
  return (
    <article className={`print-page is-slip${closed ? "" : " is-open"}`}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/winkel-logo.svg" alt="Winkel" />
      {storePhone && <p className="slip-store">WhatsApp {formatPhone(storePhone)}</p>}
      <h1>{closed ? `Factura ${invoiceName(order.invoice_number!)}` : "Pre-factura"}</h1>
      <dl>
        <div><dt>Orden</dt><dd>N.º {order.number}</dd></div>
        <div><dt>Fecha</dt><dd>{plainDate(date)}</dd></div>
        <div><dt>Hora</dt><dd>{clockTime(date)}</dd></div>
        <div><dt>Código</dt><dd>{order.customers.code}</dd></div>
        <div><dt>Cliente</dt><dd>{customerName(order)}</dd></div>
        {order.customers.phone && <div><dt>Teléfono</dt><dd>{formatPhone(order.customers.phone)}</dd></div>}
        <div><dt>Vendedora</dt><dd>{sellerOf(order)}</dd></div>
        <div><dt>Dirección</dt><dd>{addressOf(order)}{isTemporary(order) && " (temporal)"}</dd></div>
      </dl>
      <p className="print-route">Ruta: {routeOf(order)}</p>
      {order.note && <p><strong>Nota:</strong> {order.note}</p>}
      <table>
        <thead><tr>{!closed && <th />}<th>Cant.</th><th>Descripción</th>{closed && <th>Importe</th>}</tr></thead>
        <tbody>
          {order.customer_order_items.map((item) => (
            <tr key={item.variant_id}>
              {!closed && <td><span className="print-check" /></td>}
              <td><strong>{item.quantity}</strong></td>
              <td>{itemName(item)}<small>{closed ? `${money(Number(item.unit_price))} c/u` : item.inventory_variants?.barcode}</small></td>
              {closed && <td>{money(Number(item.unit_price) * item.quantity)}</td>}
            </tr>
          ))}
        </tbody>
      </table>
      <p className="print-total"><span>{order.units} {order.units === 1 ? "artículo" : "artículos"}</span>{closed && <strong>{money(Number(order.total))}</strong>}</p>
      {closed && (
        <>
          {chargesText(order) && <p>{chargesText(order)}</p>}
          {Number(order.paid) > 0 && <p>Abonado: {money(Number(order.paid))}</p>}
          <p><strong>{paymentText(order)}</strong></p>
          <p className="slip-store">¡Gracias por su compra!</p>
        </>
      )}
    </article>
  );
}

/** Para probar la impresora con el diseño de verdad. */
export const sampleOrder = {
  number: 0, packages: 2, fragile_sheets: 0, assigned_name: null, order_packages: [{ position: 1, barcode: "2000000000008" }], invoice_number: null, collected_at: null, confirmed_at: null, created_at: new Date().toISOString(), delivery_method: "delivery", delivery_address: null, source: "store", seller_name: "Vendedora de prueba", note: null, units: 5, total: 5480, paid: 0, shipping_cost: 0, discount: 0, promo_discount: 0, coupon_discount: 0, points_used: 0, promotions: [],
  customers: { code: "WIN-00000", first_name: "Cliente", last_name: "de prueba", phone: "8095550000", address: "Calle Principal 1", sector: "Centro", municipality: "Santiago", province: "Santiago", price_type: null, delivery_routes: { name: "SANTIAGO" } },
  customer_order_items: [
    { variant_id: "1", product_name: "Artículo de prueba", option_name: "Rosado", quantity: 3, unit_price: 90, scanned: 0, inventory_variants: { barcode: "2000000000008" } },
    { variant_id: "2", product_name: "Otro artículo, con un nombre más largo", option_name: "Diseño 2 · Grande", quantity: 2, unit_price: 2605, scanned: 0, inventory_variants: { barcode: "2000000000015" } },
  ],
} as unknown as Order;

/** Lo que el delivery cobra, en grande. */
function PackagePayment({ order }: { order: Order }) {
  const due = order.collected_at || order.delivery_method === "agency" ? 0 : dueOf(order);
  const transfer = Number(order.transfer_amount);
  const title = due === 0 ? "No cobrar" : order.payment_method === "transfer" ? "Cobrar por transferencia" : order.payment_method === "mixed" ? "Cobrar" : "Cobrar en efectivo";
  return (
    <p className="package-pay">
      <span>{title}</span>
      <strong>{due === 0 ? "PAGADO" : money(due)}</strong>
      {due > 0 && order.payment_method === "mixed" && <span>{money(due - transfer)} en efectivo · {money(transfer)} por transferencia</span>}
    </p>
  );
}

/** Imprime las hojas de embalaje de uno o varios pedidos, con el WhatsApp de su vendedora. */
export function PackageJob({ orders, positions, fragile, onDone }: { orders: Order[]; positions?: number[]; fragile?: number; onDone: () => void }) {
  const [whatsapps, setWhatsapps] = useState<Record<string, string> | null>(null);
  useEffect(() => { void staffWhatsapps().then(setWhatsapps); }, []);
  if (!whatsapps) return null;
  return <PrintJob kind="package" onDone={onDone}>{orders.map((order) => <PackageSheets key={order.id} order={order} positions={positions} fragile={fragile} whatsapps={whatsapps} />)}</PrintJob>;
}

/** "positions" imprime solo esos paquetes; "fragile", otra cantidad de hojas de «Frágil». */
export function PackageSheets({ order, positions, fragile = order.fragile_sheets, whatsapps = {} }: { order: Order; positions?: number[]; fragile?: number; whatsapps?: Record<string, string> }) {
  const total = order.packages ?? 0;
  const now = new Date().toISOString();
  // Lo que se vendió en la página, o sin vendedora con número, lleva el de la tienda.
  const whatsapp = (order.source === "store" && order.seller_id && whatsapps[order.seller_id]) || storePhone;
  const sheets = order.order_packages.filter(({ position }) => !positions || positions.includes(position)).sort((first, second) => first.position - second.position).map(({ position, barcode }) => (
    <article className="print-page is-package" key={position}>
      <header>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src="/winkel-logo.svg" alt="Winkel" />
        <span>Pedido<strong>N.º {order.number}</strong></span>
      </header>
      <p className="package-route"><small>Ruta</small>{routeOf(order)}</p>
      <div className="package-scan">
        <p>Paquete<strong>{position} de {total}</strong></p>
        <QrCode text={packageLink(barcode)} />
      </div>
      <p className="package-customer"><strong>{customerName(order)}</strong><strong>{order.customers.phone ? formatPhone(order.customers.phone) : "Sin teléfono"}</strong></p>
      <p className="package-address">{addressOf(order)}{isTemporary(order) && " (dirección temporal)"}</p>
      <PackagePayment order={order} />
      <div className="package-foot">
      <dl>
        <div><dt>Código</dt><dd>{order.customers.code}</dd></div>
        <div><dt>Vendedora</dt><dd>{sellerOf(order)}</dd></div>
        {whatsapp && <div><dt>WhatsApp</dt><dd>{formatPhone(whatsapp)}</dd></div>}
        <div><dt>Fecha</dt><dd>{plainDate(now)}</dd></div>
        <div><dt>Hora</dt><dd>{clockTime(now)}</dd></div>
        {order.assigned_name && <div><dt>Delivery</dt><dd>{order.assigned_name}</dd></div>}
      </dl>
      <Barcode code={barcode} />
      </div>
      {order.note && <p className="package-note"><strong>Nota:</strong> {order.note}</p>}
      <p className="package-web">www.winkel.com.do</p>
    </article>
  ));
  return (
    <>
      {sheets}
      {Array.from({ length: fragile }, (_, index) => (
        <FragileSheet key={`fragile-${index}`} />
      ))}
    </>
  );
}
