"use client";

import { useEffect, useState, type ReactNode } from "react";
import Barcode from "@/components/barcode";
import { formatPhone } from "@/lib/dominican-republic";
import { addressOf, chargesText, customerName, invoiceName, isTemporary, itemName, money, paymentText, routeOf, sellerOf, shortDate, type Order } from "@/lib/orders";

export const papers = {
  "80mm": { label: "Recibo térmico de 80 mm", page: "80mm auto", width: "72mm", margin: "3mm" },
  "58mm": { label: "Recibo térmico de 58 mm", page: "58mm auto", width: "48mm", margin: "3mm" },
  letter: { label: "Hoja carta", page: "letter", width: "100%", margin: "10mm" },
  label4x6: { label: "Etiqueta de 4 × 6 pulgadas", page: "4in 6in", width: "100%", margin: "3mm" },
  label2x1: { label: "Etiqueta de 2 × 1.2 pulgadas", page: "2in 1.2in", width: "100%", margin: "1mm" },
} as const;
export type Paper = keyof typeof papers;

export const printKinds = {
  slip: { label: "Conduces y recibos", key: "winkel-printer-paper", paper: "80mm", papers: ["80mm", "58mm", "letter"] },
  package: { label: "Hojas de embalaje", key: "winkel-package-paper", paper: "label4x6", papers: ["label4x6", "80mm", "letter"] },
  barcode: { label: "Etiquetas de código de barra", key: "winkel-barcode-paper", paper: "label2x1", papers: ["label2x1", "80mm", "58mm"] },
} as const satisfies Record<string, { label: string; key: string; paper: Paper; papers: readonly Paper[] }>;
export type PrintKind = keyof typeof printKinds;

export function savedPaper(kind: PrintKind): Paper {
  const saved = window.localStorage.getItem(printKinds[kind].key);
  return printKinds[kind].papers.find((paper) => paper === saved) ?? printKinds[kind].paper;
}

// Se monta al pulsar imprimir: abre la ventana de impresión y avisa al cerrarla.
export function PrintJob({ kind, onDone, children }: { kind: PrintKind; onDone: () => void; children: ReactNode }) {
  const [paper, setPaper] = useState<Paper | null>(null);
  useEffect(() => setPaper(savedPaper(kind)), [kind]);
  useEffect(() => {
    if (!paper) return;
    const timer = window.setTimeout(() => {
      window.print();
      onDone();
    }, 100);
    return () => window.clearTimeout(timer);
    // Solo debe imprimir una vez, aunque la pantalla se actualice.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [paper]);
  if (!paper) return null;
  const { page, width, margin } = papers[paper];
  return (
    <>
      <style>{`@media print { @page { size: ${page}; margin: ${margin}; } .print-job { width: ${width}; } }`}</style>
      <div className={`staff-print print-job is-${paper}`}>{children}</div>
    </>
  );
}

export function BarcodeLabel({ name, option, children }: { name: string; option: string; children: ReactNode }) {
  return <article className="print-page is-barcode"><strong>{name}</strong><span>{option}</span>{children}</article>;
}

function Destination({ order }: { order: Order }) {
  return (
    <>
      <p><strong>{customerName(order)}</strong><br />{order.customers.code} · {order.customers.phone ? formatPhone(order.customers.phone) : "Sin teléfono"}</p>
      <p>{addressOf(order)}{isTemporary(order) && " (dirección temporal)"}</p>
      {order.note && <p><strong>Nota:</strong> {order.note}</p>}
    </>
  );
}

export function OrderSlip({ order }: { order: Order }) {
  return (
    <article className="print-page">
      <header><strong>WINKEL</strong><span>{order.invoice_number ? `Factura ${invoiceName(order.invoice_number)}` : `Conduce N.º ${order.number}`}</span></header>
      <p className="print-route">Ruta: {routeOf(order)}</p>
      <Destination order={order} />
      <p>{shortDate(order.confirmed_at ?? order.created_at)} · {sellerOf(order)}{order.invoice_number && ` · Pedido N.º ${order.number}`}</p>
      <table>
        <thead><tr><th /><th>Cant.</th><th>Artículo</th><th>Importe</th></tr></thead>
        <tbody>
          {order.customer_order_items.map((item) => (
            <tr key={item.variant_id}>
              <td><span className="print-check" /></td>
              <td>{item.quantity}</td>
              <td>{itemName(item)}<small>{item.inventory_variants?.barcode} · {money(Number(item.unit_price))} c/u</small></td>
              <td>{money(Number(item.unit_price) * item.quantity)}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <p className="print-total"><span>{order.units} artículos · {order.wholesale ? "Al por mayor" : "Al detalle"}</span><strong>{money(Number(order.total))}</strong></p>
      {chargesText(order) && <p>{chargesText(order)}</p>}
      {Number(order.paid) > 0 && <p>Abonado: {money(Number(order.paid))}</p>}
      <p><strong>{paymentText(order)}</strong></p>
    </article>
  );
}

/** "positions" imprime solo esos paquetes; "fragile", otra cantidad de hojas de «Frágil». */
export function PackageSheets({ order, positions, fragile = order.fragile_sheets }: { order: Order; positions?: number[]; fragile?: number }) {
  const total = order.packages ?? 0;
  const sheets = order.order_packages.filter(({ position }) => !positions || positions.includes(position)).sort((first, second) => first.position - second.position).map(({ position, barcode }) => (
    <article className="print-page is-package" key={position}>
      <header><strong>WINKEL</strong><span>Pedido N.º {order.number}</span></header>
      <p className="print-route">{routeOf(order)}</p>
      <Destination order={order} />
      <p><strong>{paymentText(order)}</strong></p>
      <p className="print-package">Paquete {position} de {total}</p>
      <Barcode code={barcode} />
    </article>
  ));
  return (
    <>
      {sheets}
      {Array.from({ length: fragile }, (_, index) => (
        <article className="print-page is-fragile" key={`fragile-${index}`}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 2h10l-1 7a4 4 0 0 1-8 0ZM12 13v7M8 21h8M12.5 2l-1.5 3 2 1.5-1 2" /></svg>
          <strong>FRÁGIL</strong>
          <p>MANEJAR CON CUIDADO</p>
          <small>WINKEL · Pedido N.º {order.number}</small>
        </article>
      ))}
    </>
  );
}
