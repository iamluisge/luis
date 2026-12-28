import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { receiptTicket, type Receipt } from "@/lib/receipt";
import { hasWhaticket, uploadPhoto } from "@/lib/whaticket";

/** Con más artículos, WhatsApp reduce tanto la foto que no se lee: esas van solo con el enlace. */
const photoLines = 40;
const width = 760;
const rowsOf = (text: string, perRow: number) => Math.max(1, Math.ceil(text.length / perRow));

/** La pre-factura en PNG (solo en el servidor), con el mismo contenido que la página del enlace. */
async function receiptPhoto(receipt: Receipt) {
  const ticket = receiptTicket(receipt);
  const logo = await readFile(join(process.cwd(), "public", "winkel-logo-papel.png"));
  // La foto necesita su altura de antemano: se calcula con los renglones que ocupa cada parte.
  const height = 410 + ticket.details.length * 38
    + ticket.lines.reduce((sum, line) => sum + 30 + rowsOf(line.name, 21) * 32 + line.options.reduce((rows, option) => rows + rowsOf(`${option.label}: ${option.value}`, 24) * 30, 0), 0)
    + ticket.totals.reduce((sum, line) => sum + (line.strong ? 58 : 40), 0)
    + ticket.notes.reduce((sum, note) => sum + rowsOf(note, 62) * 28, 0);
  const cell = (text: string, size: number) => <div style={{ width: size, display: "flex", justifyContent: "flex-end" }}>{text}</div>;
  const response = new ImageResponse(
    <div style={{ width: "100%", height: "100%", padding: "32px 36px", display: "flex", flexDirection: "column", background: "#fff", color: "#111", fontSize: 26 }}>
      <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={`data:image/png;base64,${logo.toString("base64")}`} alt="" height={130} />
        <div style={{ marginTop: 14 }}>{ticket.place}</div>
        <div>{ticket.phone}</div>
        <div style={{ margin: "10px 0 16px", fontSize: 34 }}>{ticket.title}</div>
      </div>
      {ticket.details.map(([left, right]) => <div key={left} style={{ height: 38, display: "flex", justifyContent: "space-between" }}><div>{left}</div><div>{right}</div></div>)}
      <div style={{ margin: "14px 0 6px", padding: "8px 10px", display: "flex", border: "2px solid #111", fontSize: 22 }}><div style={{ flex: 1, display: "flex" }}>DESCRIPCIÓN</div>{cell("CANT.", 80)}{cell("PRECIO", 140)}{cell("TOTAL", 150)}</div>
      {ticket.lines.map((line, index) => (
        <div key={index} style={{ padding: "10px 12px", display: "flex", borderBottom: "1px solid #ddd", fontSize: 24 }}>
          <div style={{ flex: 1, display: "flex", flexDirection: "column" }}>
            <div>{line.name}</div>
            {line.options.map((option) => <div key={option.label} style={{ color: "#555", fontSize: 21 }}>{`${option.label}: ${option.value}`}</div>)}
          </div>
          {cell(line.quantity, 80)}{cell(line.price, 140)}{cell(line.total, 150)}
        </div>
      ))}
      <div style={{ marginTop: 18, display: "flex", flexDirection: "column" }}>
        {ticket.totals.map((line) => <div key={line.label} style={{ margin: line.strong ? "8px 0" : 0, height: line.strong ? 42 : 40, display: "flex", justifyContent: "flex-end", fontSize: line.strong ? 34 : 27 }}>{`${line.label}: ${line.amount}`}</div>)}
      </div>
      <div style={{ marginTop: 18, display: "flex", flexDirection: "column", color: "#555", fontSize: 20 }}>{ticket.notes.map((note) => <div key={note}>{note}</div>)}</div>
    </div>,
    { width, height },
  );
  return response.arrayBuffer();
}

/** Deja la foto lista en WhaTicket. Si algo falla, el mensaje sale igual con su enlace. */
export async function receiptPhotoKey(receipt: Receipt) {
  if (!hasWhaticket() || receipt.items.length > photoLines) return undefined;
  try {
    return await uploadPhoto(await receiptPhoto(receipt), `winkel-${receipt.number}.png`);
  } catch (error) {
    console.error("No se pudo preparar la foto de la pre-factura.", error);
    return undefined;
  }
}
