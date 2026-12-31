import { attemptReasons } from "@/lib/deliveries";
import { money, orderStatuses, type OrderStatus } from "@/lib/orders";
import { changeReasons } from "@/lib/receipt";

/** Una línea de "order_history": quién hizo qué, y cuándo. Solo la ve el personal. */
export type HistoryEntry = { id: number; at: string; actor: string | null; kind: "staff" | "customer" | "winky" | "system"; event: string; detail: Record<string, unknown> };

export const historyActor = ({ kind, actor }: HistoryEntry) => kind === "winky" ? "Winky" : kind === "customer" ? "El cliente" : kind === "system" ? "El sistema" : actor || "Alguien del personal";

const text = (value: unknown) => typeof value === "string" ? value : "";
const amount = (value: unknown) => money(Number(value) || 0);
const itemOf = (detail: HistoryEntry["detail"]) => [text(detail.name), text(detail.option) && `(${text(detail.option)})`].filter(Boolean).join(" ");
const from = <Names extends Record<string, string>>(names: Names, value: unknown) => names[text(value)] ?? text(value);
const prints: Record<string, string> = { slip: "Imprimió la pre-factura", invoice: "Imprimió la factura", package: "Imprimió las hojas de embalaje" };
const returnSteps: Record<string, string> = { requested: "Se pidió", collected: "El delivery recogió", received: "Recibió en la tienda", rejected: "Rechazó", cancelled: "Canceló", sent: "Envió" };

function statusText({ detail, kind }: HistoryEntry) {
  const to = text(detail.to) as OrderStatus;
  const before = text(detail.from) as OrderStatus | "";
  switch (to) {
    case "reserved": return "Volvió a abrir el pedido como apartado";
    case "confirmed": return before === "payment_review" ? "Aprobó el pago: pedido confirmado" : detail.old ? "Se confirmó el pedido" : "Confirmó el pedido";
    case "payment_review": return "Mandó un pago a revisión";
    case "payment_rejected": return `Rechazó el pago${text(detail.reason) && `: ${text(detail.reason)}`}`;
    case "collecting": return "Pasó el pedido a Recolectando";
    case "preparing": return before === "packed" ? "Abrió el paquete para prepararlo otra vez" : "Empezó a preparar el pedido";
    case "packed": return before && before !== "preparing" ? "Devolvió el pedido a Empacado" : `Empacó el pedido${detail.packages ? ` en ${detail.packages} ${detail.packages === 1 ? "paquete" : "paquetes"}` : ""}`;
    case "shipped": return `Lo envió por agencia${text(detail.info) && `: ${text(detail.info)}`}`;
    case "received": return `Entregó el pedido${detail.cash !== undefined ? ` y cobró ${amount(detail.cash)}` : ""}`;
    case "delivered": return "Facturó el pedido";
    case "expired": return kind === "system" ? "Venció el apartado: los artículos volvieron a la tienda" : "Eliminó el apartado";
    default: return `Pasó el pedido a ${orderStatuses[to] ?? to}`;
  }
}

function entryText(entry: HistoryEntry): string {
  const { event, detail, kind } = entry;
  switch (event) {
    case "created": return kind === "customer" ? "Empezó el apartado en la página" : "Inició el apartado";
    case "taken": return "Siguió atendiendo el apartado que el cliente empezó en la página";
    case "status": return statusText(entry);
    case "item": {
      const change = detail.change === undefined ? Number(detail.to) - Number(detail.from) : Number(detail.change);
      const reason = detail.reason ? ` Motivo: ${from(changeReasons, detail.reason)}.` : "";
      const left = change < 0 && Number(detail.to) > 0 ? `, quedan ${detail.to}` : "";
      return `${change > 0 ? "Agregó" : "Quitó"} ${Math.abs(change)} × ${itemOf(detail)}${left}${reason && `.${reason}`}`;
    }
    case "price": return `Cambió el precio de ${text(detail.name)}: de ${amount(detail.from)} a ${amount(detail.to)}`;
    case "scanned": return `Verificó ${detail.units} × ${itemOf(detail)}`;
    case "supply": return `Mandó a buscar ${detail.units} ${detail.units === 1 ? "unidad" : "unidades"} a ${text(detail.groups)}`;
    case "master": return text(detail.text).startsWith("Sin código,") ? text(detail.text) : `Usó el código máster${text(detail.text) && `. ${text(detail.text)}`}`;
    case "printed": return prints[text(detail.what)] ?? "Imprimió";
    case "assigned": return detail.to ? `Asignó el pedido a ${text(detail.to)}${detail.from ? `; antes lo tenía ${text(detail.from)}` : ""}` : `Le quitó el pedido a ${text(detail.from) || "el delivery"}`;
    case "package": return `Validó el paquete ${detail.position}`;
    case "dispatched": return `Firmó que recibió ${detail.packages ? `los paquetes (${detail.packages})` : "el pedido"} para entregarlo`;
    case "deferred": return detail.later ? "No se pudo entregar en su turno: lo dejó para el retorno" : "Lo volvió a poner en su turno de la ruta";
    case "on_way": return `Salió de camino a entregarlo${detail.minutes ? `, a unos ${detail.minutes} minutos` : ""}`;
    case "undelivered": return `No pudo entregarlo: ${[from(attemptReasons, detail.reason), text(detail.text)].filter(Boolean).join(". ")}`;
    case "came_back": return `Recibió de vuelta en la tienda el pedido que tenía ${text(detail.driver) || "el delivery"}`;
    case "attempt_reviewed": return "Revisó por qué no se entregó";
    case "voucher": return `Envió un comprobante de ${amount(detail.amount)}`;
    case "payment": return detail.status === "approved" ? `Aprobó un pago de ${amount(detail.amount)}` : `Rechazó un pago de ${amount(detail.amount)}${text(detail.reason) && `: ${text(detail.reason)}`}`;
    case "deposit": return `Registró un abono de ${amount(detail.amount)}${detail.method === "transfer" ? " por transferencia" : detail.method === "cash" ? " en efectivo" : ""}`;
    case "deposit_removed": return `Eliminó el abono de ${amount(detail.amount)}`;
    case "note": return text(detail.text) ? `Escribió la nota: «${text(detail.text)}»` : "Borró la nota";
    case "shipping": return detail.to === undefined ? "Volvió a poner el envío de su zona" : `Cambió el envío a ${amount(detail.to)}`;
    case "discount": return detail.to === undefined ? "Quitó el descuento puesto a mano" : `Puso un descuento de ${amount(detail.to)}`;
    case "coupon": return detail.to ? `Puso el cupón ${text(detail.to)}` : `Quitó el cupón ${text(detail.from)}`;
    case "points": return detail.on ? "Usó los Winky puntos del cliente" : "Quitó los Winky puntos del cliente";
    case "address": return text(detail.text) ? `Cambió la dirección de entrega a: ${text(detail.text)}` : "Volvió a la dirección de siempre";
    case "settled": return `Cuadró el dinero con el delivery${detail.number ? ` (cuadre N.º ${detail.number})` : ""}`;
    case "return": return `${from(returnSteps, detail.status)} ${detail.kind === "return" ? "la devolución" : "el cambio"} N.º ${detail.number}${text(detail.reason) && `: ${text(detail.reason)}`}`;
    case "revoked": return `Revocó la factura${detail.invoice ? ` N.º ${detail.invoice}` : ""}. Motivo: ${text(detail.reason)}`;
    default: return "Hizo un movimiento";
  }
}

export type HistoryGroup = { id: number; at: string; actor: string; kind: HistoryEntry["kind"]; lines: string[] };

/** Junta lo que la misma persona hizo seguido en 10 minutos, para que se lea de un vistazo. */
export function groupHistory(entries: HistoryEntry[]): HistoryGroup[] {
  const merged: HistoryEntry[] = [];
  for (const entry of entries) {
    const last = merged.at(-1);
    // Subir la cantidad de uno en uno es un solo movimiento.
    if (last && entry.event === "item" && last.event === "item" && last.detail.to !== undefined && last.detail.to === entry.detail.from
      && last.detail.variant === entry.detail.variant && historyActor(last) === historyActor(entry) && !last.detail.reason) {
      merged[merged.length - 1] = { ...last, detail: { ...last.detail, to: entry.detail.to, reason: entry.detail.reason } };
      if (last.detail.from === entry.detail.to) merged.pop();
    } else merged.push(entry);
  }
  const groups: HistoryGroup[] = [];
  for (const entry of merged) {
    const actor = historyActor(entry);
    const last = groups.at(-1);
    if (last && last.actor === actor && new Date(entry.at).getTime() - new Date(last.at).getTime() < 600_000) last.lines.push(entryText(entry));
    else groups.push({ id: entry.id, at: entry.at, actor, kind: entry.kind, lines: [entryText(entry)] });
  }
  return groups;
}

export const historyTime = (at: string) => new Intl.DateTimeFormat("es-DO", { weekday: "short", day: "numeric", month: "short", hour: "numeric", minute: "2-digit", timeZone: "America/Santo_Domingo" }).format(new Date(at));
