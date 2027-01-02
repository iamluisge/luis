import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { ImageResponse } from "next/og";
import { plain, rowsOf } from "@/lib/photo-text";
import { receiptTicket, type Receipt } from "@/lib/receipt";

/** Artículos por foto: sin las fotos de los artículos caben más que en la pre-factura. */
export const linesPerInvoice = 20;
const width = 800;
const side = 32;
const inner = width - side * 2;
const amountWidth = 170;
const countWidth = 78;
const nameWidth = inner - amountWidth - countWidth;
const rule = "2px solid #000";

/** La factura tradicional en PNG (solo en el servidor): en negro sobre blanco y estrecha, como la de la impresora térmica, para que se pueda imprimir en ella. Si es larga, sale en varias numeradas. */
export async function invoicePhotos(receipt: Receipt) {
  const ticket = receiptTicket(receipt);
  const file = (...path: string[]) => readFile(join(process.cwd(), "public", ...path));
  const [logo, medium, heavy] = await Promise.all([file("winkel-logo.svg"), file("letras", "outfit-500.ttf"), file("letras", "outfit-800.ttf")]);
  const count = Math.max(1, Math.ceil(ticket.lines.length / linesPerInvoice));
  // Repartidos por igual, para que la última no quede con uno o dos.
  const perPage = Math.ceil(ticket.lines.length / count);
  const photos: ArrayBuffer[] = [];

  for (let page = 0; page < count; page += 1) {
    const parts: { height: number; view: ReactNode }[] = [];
    const add = (height: number, view: ReactNode) => parts.push({ height, view });
    const centered = (text: string, size: number, weight = 500) => add(size + 12, <div style={{ width: inner, display: "flex", alignItems: "center", justifyContent: "center", fontSize: size, fontWeight: weight }}>{text}</div>);

    if (page === 0) {
      // eslint-disable-next-line @next/next/no-img-element
      add(140, <div style={{ width: inner, display: "flex", justifyContent: "center" }}><img src={`data:image/svg+xml;base64,${logo.toString("base64")}`} alt="" width={400} height={130} /></div>);
      centered(ticket.place, 25);
      if (ticket.phone) centered(ticket.phone, 27, 800);
    }
    add(82, <div style={{ width: inner, height: 66, marginTop: 8, display: "flex", alignItems: "center", justifyContent: "center", background: "#000", color: "#fff", fontSize: 36, fontWeight: 800, letterSpacing: 2 }}>{`${ticket.title.toLocaleUpperCase("es")} ${ticket.number}`}</div>);
    if (count > 1) centered(`Página ${page + 1} de ${count} · Artículos ${page * perPage + 1} al ${Math.min(ticket.lines.length, (page + 1) * perPage)} de ${ticket.lines.length}`, 24);
    if (page === 0) {
      const details = [{ label: "Orden", value: `N.º ${receipt.number}` }, ...ticket.details];
      add(details.length * 38 + 16, (
        <div style={{ width: inner, display: "flex", flexDirection: "column" }}>
          {details.map(({ label, value }) => <div key={label} style={{ height: 38, display: "flex", alignItems: "center", fontSize: 27 }}><div style={{ width: 160, display: "flex" }}>{`${label}:`}</div><div style={{ width: inner - 160, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: 800 }}>{plain(value)}</div></div>)}
        </div>
      ));
    }

    add(46, (
      <div style={{ width: inner, height: 46, display: "flex", alignItems: "center", borderTop: rule, borderBottom: rule, fontSize: 25, fontWeight: 800 }}>
        <div style={{ width: countWidth, display: "flex" }}>Cant.</div><div style={{ width: nameWidth, display: "flex" }}>Descripción</div><div style={{ width: amountWidth, display: "flex", justifyContent: "flex-end" }}>Importe</div>
      </div>
    ));
    for (const line of ticket.lines.slice(page * perPage, (page + 1) * perPage)) {
      const detail = [line.options, `${line.price} c/u`].filter(Boolean).join(" · ");
      const height = Math.min(3, rowsOf(line.name, 27)) * 31 + Math.min(2, rowsOf(detail, 38)) * 28 + 20;
      add(height, (
        <div style={{ width: inner, height, paddingTop: 9, display: "flex", borderBottom: "1px solid #000", fontSize: 27, lineHeight: "31px" }}>
          <div style={{ width: countWidth, display: "flex", fontWeight: 800 }}>{String(line.quantity)}</div>
          <div style={{ width: nameWidth, display: "flex", flexDirection: "column" }}>
            <div style={{ width: nameWidth - 12, display: "block", lineClamp: 3, fontWeight: 800 }}>{line.name}</div>
            <div style={{ width: nameWidth - 12, display: "block", lineClamp: 2, fontSize: 23, lineHeight: "28px" }}>{detail}</div>
          </div>
          <div style={{ width: amountWidth, display: "flex", justifyContent: "flex-end", fontWeight: 800 }}>{line.total}</div>
        </div>
      ));
    }

    if (page < count - 1) centered(`Sigue en la página ${page + 2}`, 25, 800);
    else {
      const heightOf = ({ reason }: { reason?: string }) => reason ? 66 : 40;
      const lines = ticket.totals.filter(({ kind }) => kind !== "due");
      const due = ticket.totals.find(({ kind }) => kind === "due")!;
      add(lines.reduce((sum, line) => sum + heightOf(line), 0) + 58, (
        <div style={{ width: inner, paddingTop: 10, display: "flex", flexDirection: "column", fontSize: 27 }}>
          <div style={{ height: 40, display: "flex" }}>{ticket.units}</div>
          {lines.map((line) => (
            <div key={line.label} style={{ height: heightOf(line), display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", flexDirection: "column" }}><div style={{ width: 500, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap" }}>{line.label}</div>{line.reason && <div style={{ display: "flex", fontSize: 22 }}>{line.reason}</div>}</div>
              <div style={{ display: "flex", fontWeight: 800 }}>{line.amount}</div>
            </div>
          ))}
        </div>
      ));
      add(92, <div style={{ width: inner, height: 76, display: "flex", alignItems: "center", justifyContent: "space-between", borderTop: "4px solid #000", borderBottom: "4px solid #000", fontSize: 38, fontWeight: 800 }}><div style={{ display: "flex" }}>{due.label.toLocaleUpperCase("es")}</div><div style={{ display: "flex" }}>{plain(due.amount)}</div></div>);
      for (const text of [...(ticket.points.length > 0 ? [`Winky puntos: ${ticket.points.join(" ")}`] : []), ticket.returns, ...ticket.notes]) {
        const height = rowsOf(text, 52) * 31 + 28;
        add(height + 14, <div style={{ width: inner, height, padding: "0 18px", display: "flex", alignItems: "center", border: rule, fontSize: 24, lineHeight: "31px" }}><div style={{ width: inner - 40, display: "block" }}>{text}</div></div>);
      }
      centered("¡Gracias por comprar en Winkel!", 28, 800);
    }

    const height = parts.reduce((sum, part) => sum + part.height, 56);
    // De una en una: dibujar varias a la vez gasta mucha memoria.
    photos.push(await new ImageResponse(
      <div style={{ width, height, padding: `28px ${side}px`, display: "flex", flexDirection: "column", background: "#fff", color: "#000", fontFamily: "Outfit", fontWeight: 500 }}>
        {parts.map(({ height: tall, view }, index) => <div key={index} style={{ width: inner, height: tall, flexShrink: 0, display: "flex" }}>{view}</div>)}
      </div>,
      { width, height, fonts: [{ name: "Outfit", data: medium, weight: 500 }, { name: "Outfit", data: heavy, weight: 800 }] },
    ).arrayBuffer());
  }
  return photos;
}
