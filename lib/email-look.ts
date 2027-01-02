import { alertReasons, alertTitle, strikeReason, type CustomerAlert } from "@/lib/customer-alert";
import { publicSite } from "@/lib/deliveries";
import { changeText, priceText, receiptTicket, type OrderChange, type Receipt } from "@/lib/receipt";
import type { PriceChange } from "@/lib/winky-news";

/**
 * El diseño de los correos: con tablas y estilos en cada parte, porque es lo que entienden todos los correos. Las fotos se cargan de la página.
 * En modo oscuro, Gmail invierte los colores lisos pero no los degradados: un texto sobre un degradado deja de leerse. Por eso todo texto va sobre un color liso, oscuro sobre claro, y Gmail lo voltea completo.
 */
const escapeHtml = (text: string) => text.replace(/[&<>"']/g, (letter) => `&#${letter.charCodeAt(0)};`);
const font = "font-family:'Trebuchet MS',Verdana,Arial,sans-serif";
const table = (style: string, rows: string, more = "") => `<table role="presentation" width="100%" cellpadding="0" cellspacing="0" ${more} style="${style}">${rows}</table>`;
const button = (link: string, name: string) => `<table role="presentation" align="center" cellpadding="0" cellspacing="0" style="margin:0 auto"><tr><td bgcolor="#b30092" style="border-radius:999px;background-color:#b30092"><a href="${escapeHtml(link)}" style="display:inline-block;padding:18px 36px;${font};color:#ffffff;font-size:18px;font-weight:bold;text-decoration:none">${escapeHtml(name)} &rarr;</a></td></tr></table>`;

/** "preview": lo que Gmail enseña al lado del asunto, antes de abrirlo. */
function frame({ title, preview, wide = false, alarm = false, image, content }: { title: string; preview: string; /** La factura, que lleva más cosas. */ wide?: boolean; /** En rojo: una alerta. */ alarm?: boolean; image: { file: string; height: number }; content: string }) {
  const inside = alarm ? "#fff3f5" : wide ? "#f6f4fa" : "#ffffff";
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="light"><meta name="supported-color-schemes" content="light"><title>${escapeHtml(title)}</title>
<style>:root { color-scheme: light; supported-color-schemes: light; }</style></head>
<body style="margin:0;padding:0">
<div style="display:none;max-height:0;overflow:hidden;opacity:0">${escapeHtml(preview)}</div>
${table("", `<tr><td align="center" style="padding:0">
${table(`max-width:${wide ? 600 : 520}px`, `<tr><td bgcolor="#e11d48" style="padding:2px;border-radius:28px;background-color:#e11d48;background-image:linear-gradient(120deg,${alarm ? "#ff2448,#ff9aa9 50%,#ff2448" : "#12e6ff,#a9b4ff 50%,#ff3bdb"})">
${table(`border-radius:26px;overflow:hidden;background-color:${inside}`, `<tr><td style="line-height:0"><img src="${publicSite()}/correo/${image.file}" width="${wide ? 596 : 516}" alt="Winkel" style="display:block;width:100%;height:auto;border:0;border-radius:26px 26px 0 0;background:#0b0b22;color:#ffffff;font:bold 30px Arial,sans-serif;line-height:${image.height}px;text-align:center"></td></tr>
${content}`, `bgcolor="${inside}"`)}
</td></tr>`)}
</td></tr>`)}
</body></html>`;
}

type Letter = { title: string; /** Los párrafos. */ text: string; button?: { name: string; link: string }; /** Un código para escribir en la página, en grande. */ code?: string; /** En pequeño, al final. */ end?: string };

/** Un aviso corto, con la portada de Winky. */
export function letterHtml({ title, text, button: action, code, end }: Letter) {
  const paragraphs = text.split(/\n{2,}/).map((part) => escapeHtml(part.trim()).replace(/\n/g, "<br>")
    .replace(/https:\/\/[^\s<]+[^\s<.,;:]/g, (link) => `<a href="${link}" style="color:#8a0071;font-weight:bold">${link.replace(/^https:\/\//, "")}</a>`));
  return frame({
    title, preview: text.replace(/\s+/g, " ").slice(0, 140), image: { file: "portada.jpg", height: 200 },
    content: `<tr><td align="center" style="padding:30px 26px 34px;${font};text-align:center">
<p style="margin:0 0 10px;color:#00697f;font-size:13px;font-weight:bold;letter-spacing:4px">WINKEL</p>
<h1 style="margin:0 0 18px;color:#14101c;font-size:28px;line-height:1.2">${escapeHtml(title)}</h1>
${code ? `<p style="margin:0 0 20px;padding:18px 10px;border:2px solid #b30092;border-radius:18px;background:#fdeefa;color:#14101c;font-size:38px;font-weight:bold;letter-spacing:10px">${escapeHtml(code)}</p>` : ""}
${paragraphs.map((part) => `<p style="margin:0 0 16px;color:#2e2838;font-size:17px;line-height:1.55">${part}</p>`).join("\n")}
${action ? `<div style="padding-top:12px">${button(action.link, action.name)}</div>` : ""}
${end ? `<p style="margin:28px 0 0;color:#5a5366;font-size:14px;line-height:1.55">${escapeHtml(end)}</p>` : ""}
</td></tr>`,
  });
}

/** La alerta de un código o de un pedido cancelado: la misma que ve en la web y que le llega por WhatsApp. */
export function alertHtml(alert: CustomerAlert) {
  const say = (text: string, style = "") => `<p style="margin:0 0 20px;color:#2a0a12;font-size:17px;line-height:1.5;${style}">${text}</p>`;
  const row = (cells: string) => `<table role="presentation" align="center" cellpadding="0" cellspacing="6" style="margin:0 auto 20px"><tr>${cells}</tr></table>`;
  const box = (inside: string) => `<div style="margin:0 0 24px;padding:18px;border:1px solid #ff2448;border-radius:18px;background:#ffdde3;color:#2a0a12;font-size:17px;line-height:1.4">${inside}</div>`;
  const title = alertTitle(alert);
  const content = alert.kind === "cancelled"
    ? say("<b>Tu código de cliente fue cancelado</b>", "font-size:19px") + badge(alert.badge)
      + row(alertReasons.map((text) => `<td width="33%" align="center" valign="middle" style="padding:14px 6px;border:1px solid #e3b6bf;border-radius:14px;background:#ffffff;${font};color:#2a0a12;font-size:13px;line-height:1.3">${text}</td>`).join(""))
      + box(alert.permanent ? "<b style=\"font-size:22px\">Cancelación definitiva</b><br>Este código ya no puede reactivarse." : "Para volver a comprar, reactívalo con un depósito de<br><b style=\"font-size:40px\">RD&#36;390</b>")
      + (alert.permanent ? "" : button(publicSite(), "Reactivar mi código"))
    : badge(alert.badge) + say(strikeReason)
      + row([1, 2, 3].map((step) => `<td width="52" height="52" align="center" style="border:2px solid ${step <= alert.total ? "#d3082c" : "#a08a90"};border-radius:50%;background:${step <= alert.total ? "#d3082c" : "#ffffff"};${font};color:${step <= alert.total ? "#ffffff" : "#2a0a12"};font-size:22px;font-weight:bold">${step <= alert.total ? "&#10005;" : step}</td>`).join(""))
      + box(`<b>Llevas ${alert.total} de 3 pedidos cancelados.</b><br>Al tercero se cancela tu código. Reactivarlo cuesta RD&#36;390.`) + button(publicSite(), "Ver mis pedidos");
  return frame({
    title, preview: alert.kind === "cancelled" ? "Tu código de cliente fue cancelado." : strikeReason, alarm: true, image: { file: alert.kind === "cancelled" ? "alerta.jpg" : "policia.jpg", height: 280 },
    content: `<tr><td align="center" style="padding:16px 22px 34px;${font};text-align:center"><h1 style="margin:0 0 12px;color:#b00020;font-size:36px;line-height:1.15">${title}</h1>${content}</td></tr>`,
  });
}
const badge = (text: string) => `<p style="margin:0 0 20px"><span style="display:inline-block;padding:9px 20px;border:1px solid #ff2448;border-radius:99px;background:#c40d28;color:#ffffff;font-size:16px;font-weight:bold">${escapeHtml(text)}</span></p>`;

/** Un aviso escrito como texto, con el diseño de Winkel. El enlace con que termina un párrafo pasa a ser el botón. */
export function plainLetter(title: string, text: string) {
  let link = "";
  const shown = text.replace(/:\s+(https:\/\/\S+)(?=\n|$)/, (_, found: string) => { link = found; return "."; });
  const name = /[?&]producto=/.test(link) ? "Ver el artículo" : link.includes("/admin/") ? "Abrir el reporte" : "Entrar a Winkel";
  return letterHtml({ title, text: shown, ...(link ? { button: { name, link } } : {}) });
}

const photoLink = (path: string) => `${publicSite()}/_next/image?url=${encodeURIComponent(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/storage/v1/object/public/product-images/${path}`)}&w=256&q=75`;

/** La factura o la pre-factura dentro del correo: lo mismo que lleva la página del enlace. "attached": la factura va también como imagen. */
export function receiptEmail({ name, title, summary, receipt, changes, prices, link, attached }: { name: string; title: string; summary: string; receipt: Receipt; changes: OrderChange[]; prices: PriceChange[]; link: string; attached: boolean }) {
  const ticket = receiptTicket(receipt);
  const card = (rows: string) => `<tr><td style="padding:0 16px 16px">${table("border:1px solid #e0dbea;border-radius:18px;background:#ffffff;overflow:hidden", rows, 'bgcolor="#ffffff"')}</td></tr>`;
  const gap = `<tr><td colspan="2" style="height:8px;font-size:0;line-height:0">&nbsp;</td></tr>`;
  const removed = changes.filter(({ quantity }) => quantity < 0).map((change) => changeText(change).replace("Retiramos ", ""));
  const others = [...changes.filter(({ quantity }) => quantity > 0).map(changeText), ...prices.map(priceText)];
  /** Lo que cambió va arriba y en su cuadro: es lo primero que el cliente tiene que ver. */
  const box = (heading: string, lines: string[], border: string, background: string, color: string) => lines.length === 0 ? "" : `<tr><td style="padding:0 16px 16px"><div style="padding:16px 18px;border:2px solid ${border};border-radius:18px;background:${background};${font};color:${color}"><div style="font-size:17px;font-weight:bold;line-height:1.35">${heading}</div>${lines.map((line) => `<div style="margin-top:8px;font-size:16px;line-height:1.45">• ${escapeHtml(line)}</div>`).join("")}</div></td></tr>`;
  const due = ticket.totals.find(({ kind }) => kind === "due")!;
  const details = ticket.details.map(({ label, value }) => `<tr><td style="padding:6px 8px 6px 18px;${font};color:#6a6478;font-size:14px">${escapeHtml(label)}</td><td align="right" style="padding:6px 18px 6px 8px;${font};color:#1a1626;font-size:15px;font-weight:bold">${escapeHtml(value)}</td></tr>`).join("");
  const items = ticket.lines.map(({ name: product, photos, options, quantity, price, total }, index) => {
    const line = index ? "border-top:1px solid #efecf4;" : "";
    const picture = photos?.[0]
      ? `<img src="${escapeHtml(photoLink(photos[0]))}" width="72" height="72" alt="" style="display:block;width:72px;height:72px;border:0;border-radius:14px;object-fit:cover;background:#f1eef6">`
      : `<div style="width:72px;height:72px;border-radius:14px;background:#f1eef6;color:#6a6478;font:bold 26px/72px Arial,sans-serif;text-align:center">${escapeHtml(product.slice(0, 1))}</div>`;
    return `<tr><td width="72" style="${line}padding:12px 0 12px 16px">${picture}</td><td style="${line}padding:12px;${font}"><div style="color:#1a1626;font-size:15px;font-weight:bold;line-height:1.3">${escapeHtml(product)}</div>${options ? `<div style="margin-top:3px;color:#6a6478;font-size:13px">${escapeHtml(options)}</div>` : ""}<div style="margin-top:3px;color:#6a6478;font-size:13px">${quantity} × ${price}</div></td><td align="right" style="${line}padding:12px 16px 12px 0;${font};color:#1a1626;font-size:16px;font-weight:bold;white-space:nowrap">${total}</td></tr>`;
  }).join("");
  const totals = ticket.totals.filter(({ kind }) => kind !== "due").map(({ label, reason, amount, kind }) => `<tr><td style="padding:6px 8px 6px 18px;${font};color:${kind ? "#c40d28" : "#1a1626"};font-size:15px">${escapeHtml(label)}${reason ? `<div style="font-size:13px">${escapeHtml(reason)}</div>` : ""}</td><td align="right" style="padding:6px 18px 6px 8px;${font};color:${kind ? "#c40d28" : "#1a1626"};font-size:15px;font-weight:bold;white-space:nowrap">${escapeHtml(amount)}</td></tr>`).join("");
  const note = (text: string, background: string, color: string) => `<tr><td style="padding:0 16px 12px"><div style="padding:14px 18px;border-radius:14px;background:${background};${font};color:${color};font-size:13px;line-height:1.5">${escapeHtml(text)}</div></td></tr>`;
  return frame({
    title, preview: removed.length > 0 ? `Retiramos ${removed.join(", ")}. ${summary}` : summary, wide: true, image: { file: "factura.jpg", height: 120 },
    content: `<tr><td align="center" style="padding:26px 22px 22px;${font};text-align:center">
<span style="display:inline-block;padding:7px 20px;border-radius:999px;background:#e5122d;color:#ffffff;font-size:14px;font-weight:bold;letter-spacing:2px">${ticket.title.toLocaleUpperCase("es")}</span>
<h1 style="margin:14px 0 4px;color:#1a1626;font-size:30px;line-height:1.2">${ticket.number}</h1>
${ticket.order ? `<p style="margin:0 0 4px;color:#6a6478;font-size:15px">${ticket.order}</p>` : ""}
<p style="margin:16px 0 0;color:#1a1626;font-size:17px;line-height:1.55">Hola, <b>${escapeHtml(name)}</b>. ${escapeHtml(summary)}</p>
</td></tr>
${box("✂️ Esto se retiró de tu pedido", removed, "#e5122d", "#fff0f2", "#7a0a1c")}
${box("Otros cambios en tu pedido", others, "#d9a441", "#fff8e8", "#5c3700")}
${card(`${gap}${details}${gap}`)}
<tr><td style="padding:4px 22px 10px;${font};color:#1a1626;font-size:18px;font-weight:bold">Tu compra <span style="color:#6a6478;font-size:14px;font-weight:normal">· ${ticket.units}</span></td></tr>
${card(items)}
${card(`${gap}${totals}${gap}<tr><td bgcolor="#c40d28" style="padding:18px;background-color:#c40d28;${font};color:#ffffff;font-size:18px;font-weight:bold">${due.label}</td><td bgcolor="#c40d28" align="right" style="padding:18px;background-color:#c40d28;${font};color:#ffffff;font-size:24px;font-weight:bold;white-space:nowrap">${escapeHtml(due.amount)}</td></tr>`)}
<tr><td align="center" style="padding:8px 16px 24px">${button(link, `Ver mi ${ticket.title.toLocaleLowerCase("es")}`)}</td></tr>
${attached ? note("📎 Tu factura va también adjunta como imagen, para guardarla o imprimirla.", "#e4efff", "#123c74") : ""}
${note(ticket.returns, "#ffefcf", "#5c3700")}
${ticket.points.length > 0 ? note(`Tus Winky puntos: ${ticket.points.join(" ")}`, "#0e0a17", "#ffffff") : ""}
${ticket.notes.map((text) => note(text, "#e9e5f1", "#3d384a")).join("\n")}
<tr><td align="center" style="padding:14px 22px 28px;${font};color:#1a1626;font-size:16px;font-weight:bold;text-align:center">¡Gracias por comprar en Winkel!<div style="margin-top:6px;color:#6a6478;font-size:13px;font-weight:normal;line-height:1.6">${[ticket.phone, ticket.place].filter(Boolean).map(escapeHtml).join("<br>")}</div></td></tr>`,
  });
}
