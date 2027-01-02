import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { ImageResponse } from "next/og";
import { after } from "next/server";
import sharp from "sharp";
import { invoicePhotos, linesPerInvoice } from "@/lib/invoice-photo";
import { plain, rowsOf } from "@/lib/photo-text";
import { receiptTicket, withPoints, type Receipt } from "@/lib/receipt";
import { hasWhaticket, sendWhatsApp, uploadPhoto, type WhatsAppMessage } from "@/lib/whaticket";

/** Artículos por foto: con más, WhatsApp la reduce tanto que no se lee. */
const linesPerPhoto = 10;
/** Un pedido que necesite más fotos va solo con el enlace. */
const maxPhotos = 10;
const width = 1000;
const side = 44;
const inner = width - side * 2;

/** La foto del artículo, pequeña y en JPG: el dibujante no entiende WebP. Si no baja, la factura sale sin ella. */
async function thumbnail(path: string | undefined, size: number) {
  if (!path) return null;
  try {
    const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/${path}`, { signal: AbortSignal.timeout(6_000) });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const small = await sharp(Buffer.from(await response.arrayBuffer())).rotate().resize(size * 2, size * 2, { fit: "cover" }).flatten({ background: "#fff" }).jpeg({ quality: 82 }).toBuffer();
    return `data:image/jpeg;base64,${small.toString("base64")}`;
  } catch (error) {
    console.warn("La factura sale sin la foto de un artículo.", error);
    return null;
  }
}

type Part = { height: number; view: ReactNode };

/** La pre-factura en PNG (solo en el servidor), con el mismo contenido que la página del enlace: una foto, o varias numeradas si no cabe en una. Cada parte tiene su altura fija, porque la foto la necesita de antemano. */
export async function receiptPhotos(receipt: Receipt) {
  const ticket = receiptTicket(receipt);
  const file = (...path: string[]) => readFile(join(process.cwd(), "public", ...path));
  const count = Math.max(1, Math.ceil(ticket.lines.length / linesPerPhoto));
  // Repartidos por igual, para que la última no quede con uno o dos.
  const perPage = Math.ceil(ticket.lines.length / count);
  const photoSize = 112;
  const [logo, medium, heavy, thumbs] = await Promise.all([file("winkel-logo-blanco.svg"), file("letras", "outfit-500.ttf"), file("letras", "outfit-800.ttf"), Promise.all(ticket.lines.map(({ photos }) => thumbnail(photos?.[0], photoSize)))]);
  const pages: Part[][] = [];
  let parts: Part[] = [];
  const add = (height: number, view: ReactNode) => parts.push({ height, view });

  const drawHeader = () => {
    add(292, (
      <div style={{ width, height: 292, padding: `0 ${side}px`, display: "flex", alignItems: "center", justifyContent: "space-between", color: "#fff", backgroundColor: "#0a0814", backgroundImage: "linear-gradient(115deg, #8f0a2c, #0a0814 46%, #0a0814 62%, #3b1fa8)" }}>
        <div style={{ display: "flex", flexDirection: "column" }}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={`data:image/svg+xml;base64,${logo.toString("base64")}`} alt="" width={352} height={114} />
          <div style={{ marginTop: 20, display: "flex", fontSize: 26 }}>{ticket.place}</div>
          <div style={{ marginTop: 4, display: "flex", fontSize: 28, fontWeight: 800 }}>{ticket.phone}</div>
        </div>
        <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
          <div style={{ padding: "10px 26px", display: "flex", borderRadius: 99, background: "#e5122d", fontSize: 27, fontWeight: 800, letterSpacing: 2 }}>{ticket.title.toLocaleUpperCase("es")}</div>
          <div style={{ marginTop: 16, display: "flex", fontSize: 40, fontWeight: 800 }}>{ticket.number}</div>
          {ticket.order && <div style={{ marginTop: 2, display: "flex", fontSize: 25 }}>{ticket.order}</div>}
          {count > 1 && <div style={{ marginTop: 6, display: "flex", fontSize: 25 }}>{`Página 1 de ${count}`}</div>}
        </div>
      </div>
    ));

    const detailRows = Math.ceil(ticket.details.length / 2);
    add(detailRows * 84 + 40, (
      <div style={{ width: inner, height: detailRows * 84 + 40, margin: `0 ${side}px`, padding: "20px 28px", display: "flex", flexWrap: "wrap", borderRadius: 26, background: "#fff", border: "2px solid #e6e2ee" }}>
        {ticket.details.map(({ label, value }) => (
          <div key={label} style={{ width: (inner - 60) / 2, height: 84, paddingRight: 16, display: "flex", flexDirection: "column", justifyContent: "center" }}>
            <div style={{ display: "flex", color: "#6a6478", fontSize: 21 }}>{label}</div>
            <div style={{ width: (inner - 60) / 2 - 16, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 29, fontWeight: 800 }}>{plain(value)}</div>
          </div>
        ))}
      </div>
    ));
  };
  const drawShortHeader = (page: number) => add(132, (
    <div style={{ width, height: 132, padding: `0 ${side}px`, display: "flex", alignItems: "center", justifyContent: "space-between", color: "#fff", backgroundColor: "#0a0814", backgroundImage: "linear-gradient(115deg, #8f0a2c, #0a0814 46%, #0a0814 62%, #3b1fa8)" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;base64,${logo.toString("base64")}`} alt="" width={210} height={68} />
      <div style={{ display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
        <div style={{ display: "flex", fontSize: 30, fontWeight: 800 }}>{`${ticket.title} · ${ticket.number}`}</div>
        <div style={{ marginTop: 2, display: "flex", fontSize: 25 }}>{`Página ${page + 1} de ${count}`}</div>
      </div>
    </div>
  ));
  const drawLines = (page: number) => {
    const from = page * perPage;
    const lines = ticket.lines.slice(from, from + perPage);
    add(46, <div style={{ width: inner, height: 46, margin: `0 ${side}px`, display: "flex", alignItems: "flex-end", justifyContent: "space-between" }}><div style={{ display: "flex", fontSize: 32, fontWeight: 800 }}>Tu compra</div><div style={{ display: "flex", color: "#6a6478", fontSize: 25 }}>{count > 1 ? `Productos ${from + 1} al ${from + lines.length} de ${ticket.lines.length}` : ticket.units}</div></div>);
    const lineHeight = photoSize + 36;
    const nameWidth = inner - photoSize - 28 * 2 - 24 - 230;
    add(lines.length * lineHeight + 4, (
      <div style={{ width: inner, height: lines.length * lineHeight + 4, margin: `0 ${side}px`, display: "flex", flexDirection: "column", overflow: "hidden", borderRadius: 26, background: "#fff", border: "2px solid #e6e2ee" }}>
        {lines.map((line, index) => (
          <div key={index} style={{ width: inner - 4, height: lineHeight, padding: "0 28px", display: "flex", alignItems: "center", borderTop: index ? "2px solid #efecf4" : "0" }}>
            {thumbs[from + index]
              // eslint-disable-next-line @next/next/no-img-element
              ? <img src={thumbs[from + index]!} alt="" width={photoSize} height={photoSize} style={{ borderRadius: 18 }} />
              : <div style={{ width: photoSize, height: photoSize, display: "flex", alignItems: "center", justifyContent: "center", borderRadius: 18, background: "#f1eef6", color: "#6a6478", fontSize: 34, fontWeight: 800 }}>{line.name.slice(0, 1)}</div>}
            <div style={{ width: nameWidth, marginLeft: 24, display: "flex", flexDirection: "column" }}>
              <div style={{ width: nameWidth, display: "block", lineClamp: 2, fontSize: 28, fontWeight: 800, lineHeight: 1.15 }}>{line.name}</div>
              {line.options && <div style={{ width: nameWidth, marginTop: 3, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", color: "#6a6478", fontSize: 23 }}>{line.options}</div>}
            </div>
            <div style={{ width: 230, display: "flex", flexDirection: "column", alignItems: "flex-end" }}>
              <div style={{ display: "flex", fontSize: 31, fontWeight: 800 }}>{line.total}</div>
              <div style={{ display: "flex", color: "#6a6478", fontSize: 23 }}>{`${line.quantity} × ${line.price}`}</div>
            </div>
          </div>
        ))}
      </div>
    ));
  };

  for (let page = 0; page < count; page += 1) {
    parts = [];
    pages.push(parts);
    if (page === 0) drawHeader();
    else drawShortHeader(page);
    drawLines(page);
    if (page < count - 1) add(50, <div style={{ width, height: 50, display: "flex", justifyContent: "center", color: "#6a6478", fontSize: 26, fontWeight: 800 }}>{`Sigue en la página ${page + 2}`}</div>);
  }
  const plainTotals = ticket.totals.filter(({ kind }) => kind !== "due");
  const due = ticket.totals.find(({ kind }) => kind === "due")!;
  const heightOf = ({ reason }: { reason?: string }) => reason ? 78 : 50;
  const totalsHeight = plainTotals.reduce((sum, line) => sum + heightOf(line), 0) + 40;
  add(totalsHeight + 118, (
    <div style={{ width: inner, height: totalsHeight + 118, margin: `0 ${side}px`, display: "flex", flexDirection: "column", overflow: "hidden", borderRadius: 26, background: "#fff", border: "2px solid #e6e2ee" }}>
      <div style={{ height: totalsHeight, padding: "20px 28px", display: "flex", flexDirection: "column" }}>
        {plainTotals.map((line) => (
          <div key={line.label} style={{ height: heightOf(line), display: "flex", alignItems: "center", justifyContent: "space-between", color: line.kind ? "#0a6b3a" : "#1a1626", fontSize: 28 }}>
            <div style={{ display: "flex", flexDirection: "column" }}><div style={{ width: 560, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontWeight: line.kind ? 800 : 500 }}>{line.label}</div>{line.reason && <div style={{ display: "flex", fontSize: 22 }}>{line.reason}</div>}</div>
            <div style={{ display: "flex", fontWeight: 800 }}>{line.amount}</div>
          </div>
        ))}
      </div>
      <div style={{ width: inner - 4, height: 114, padding: "0 28px", display: "flex", alignItems: "center", justifyContent: "space-between", color: "#fff", backgroundImage: "linear-gradient(110deg, #e5122d, #7d0b22)" }}>
        <div style={{ display: "flex", fontSize: 32, fontWeight: 800 }}>{due.label}</div>
        <div style={{ display: "flex", fontSize: 52, fontWeight: 800, letterSpacing: -1 }}>{plain(due.amount)}</div>
      </div>
    </div>
  ));

  if (ticket.points.length > 0) {
    const height = ticket.points.length * 38 + 92;
    add(height, (
      <div style={{ width: inner, height, margin: `0 ${side}px`, padding: "0 28px", display: "flex", flexDirection: "column", justifyContent: "center", borderRadius: 26, color: "#fff", backgroundColor: "#0a0814", backgroundImage: "linear-gradient(110deg, #b30092, #0a0814 45%, #0a0814 60%, #007b95)" }}>
        <div style={{ marginBottom: 8, display: "flex", fontSize: 30, fontWeight: 800 }}>Tus Winky puntos</div>
        {ticket.points.map((text) => <div key={text} style={{ height: 38, display: "flex", alignItems: "center", fontSize: 25 }}>{text}</div>)}
      </div>
    ));
  }
  const note = (text: string, look: { background: string; color: string }) => {
    const height = rowsOf(text, 74) * 32 + 36;
    add(height, <div style={{ width: inner, height, margin: `0 ${side}px`, padding: "0 28px", display: "flex", alignItems: "center", borderRadius: 22, fontSize: 24, lineHeight: "32px", ...look }}><div style={{ width: inner - 56, display: "block" }}>{text}</div></div>);
  };
  note(ticket.returns, { background: "#ffefcf", color: "#5c3700" });
  for (const text of ticket.notes) note(text, { background: "#e9e5f1", color: "#3d384a" });
  add(50, <div style={{ width, height: 50, display: "flex", justifyContent: "center", fontSize: 26, fontWeight: 800 }}>¡Gracias por comprar en Winkel!</div>);

  const gap = 22;
  const drawn: ArrayBuffer[] = [];
  // De una en una: dibujar varias a la vez gasta mucha memoria.
  for (const page of pages) {
    const height = page.reduce((sum, part) => sum + part.height + gap, 10);
    drawn.push(await new ImageResponse(
      <div style={{ width, height, display: "flex", flexDirection: "column", gap, background: "#f6f4fa", color: "#1a1626", fontFamily: "Outfit", fontWeight: 500 }}>
        {page.map(({ height: tall, view }, index) => <div key={index} style={{ width, height: tall, flexShrink: 0, display: "flex" }}>{view}</div>)}
      </div>,
      { width, height, fonts: [{ name: "Outfit", data: medium, weight: 500 }, { name: "Outfit", data: heavy, weight: 800 }] },
    ).arrayBuffer());
  }
  return drawn;
}

/** Lo que dice cada foto a partir de la segunda. */
export const photoCaption = (receipt: Receipt, page: number, pages: number) => {
  const due = receiptTicket(receipt).totals.find(({ kind }) => kind === "due")!;
  return `Página ${page} de ${pages}${page === pages ? ` · ${due.label}: ${due.amount}` : ""}`;
};

/** Ya facturado, sale la factura tradicional; antes, la pre-factura a color. */
const photosOf = (receipt: Receipt) => receipt.invoice_number !== null ? invoicePhotos(receipt) : receiptPhotos(receipt);

/** Deja las fotos listas en WhaTicket, en orden. Si algo falla, el mensaje sale igual con su enlace. */
export async function receiptPhotoKeys(receipt: Receipt) {
  if (!hasWhaticket() || receipt.items.length > (receipt.invoice_number !== null ? linesPerInvoice : linesPerPhoto) * maxPhotos) return [];
  try {
    const photos = await photosOf(receipt);
    return await Promise.all(photos.map((photo, index) => uploadPhoto(photo, `winkel-${receipt.number}${photos.length > 1 ? `-${index + 1}` : ""}.png`)));
  } catch (error) {
    console.error("No se pudo preparar la foto de la pre-factura.", error);
    return [];
  }
}

/** Manda la factura o la pre-factura: la primera foto con el texto y el enlace, y detrás las demás, numeradas. Contesta en cuanto sale la primera. */
export async function sendReceipt(message: Omit<WhatsAppMessage, "photo">, receipt: Receipt, options: Parameters<typeof sendWhatsApp>[1]) {
  const [first, ...rest] = await receiptPhotoKeys(receipt);
  const pages = rest.length + 1;
  const text = withPoints(message.body, receipt).split("\n\n");
  if (pages > 1) text.splice(-1, 0, `Va en ${pages} imágenes: esta es la 1 de ${pages}.`);
  const failure = await sendWhatsApp([{ ...message, body: text.join("\n\n"), photo: first }], options);
  if (!failure && pages > 1) after(async () => {
    for (const [index, photo] of rest.entries()) {
      // De una en una y con un respiro, para que lleguen en orden.
      await new Promise((resolve) => setTimeout(resolve, 1500));
      const missed = await sendWhatsApp([{ ...message, body: photoCaption(receipt, index + 2, pages), photo }], { ...options, extraPhoto: true });
      if (missed) console.error(`No salió la página ${index + 2} de la factura del pedido ${receipt.number}: ${missed}.`);
    }
  });
  return failure;
}
