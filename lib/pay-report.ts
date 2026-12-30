import { clock, hoursText, type AttendanceDay, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { money } from "@/lib/orders";

export type CutKind = "absent" | "late" | "lunch" | "early" | "no_return" | "no_exit" | "remote" | "short" | "idle" | "before" | "extra" | "adjust";
/** Un motivo del descuento. "amount" es negativo cuando es a su favor, como las horas extra que reponen. */
export type Cut = { kind: CutKind; minutes: number; amount: number; days: { day: string; minutes: number; amount: number; /** La hora que marcó. */ at: string | null }[] };

export const cutNames: Record<CutKind, string> = {
  absent: "Faltas", late: "Llegadas tarde", lunch: "Almuerzo pasado de la hora", early: "Salidas antes de la hora", no_return: "Días sin marcar el regreso del almuerzo", no_exit: "Días sin marcar la salida",
  remote: "Horas remotas sin completar", short: "Horas sin completar", idle: "Tiempo sin actividad en el sistema", before: "Días antes de empezar a trabajar", extra: "Horas extra que repusieron", adjust: "Ajuste al sueldo de la quincena",
};
const order: CutKind[] = ["absent", "late", "lunch", "early", "no_return", "no_exit", "remote", "short", "idle", "before", "extra", "adjust"];
const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Los minutos que le faltaron un día, repartidos por motivo. */
function dayParts(day: AttendanceDay, remote: boolean): { kind: CutKind; minutes: number; at: string | null }[] {
  if (day.missing <= 0) return [];
  if (day.state === "not_hired") return [{ kind: "before", minutes: day.missing, at: null }];
  if (day.state === "absent") return [{ kind: "absent", minutes: day.missing, at: null }];
  if (remote) return [{ kind: "remote", minutes: day.missing, at: null }];
  let left = day.missing;
  const take = (kind: CutKind, minutes: number, at: string | null) => {
    const taken = Math.min(left, minutes);
    left -= taken;
    return { kind, minutes: taken, at };
  };
  return [
    take("late", day.late, day.came_at), take("lunch", day.lunch_over, day.lunch_in_at), take("early", day.early, day.left_at),
    take(day.state === "no_return" ? "no_return" : day.state === "no_exit" ? "no_exit" : "short", left, null),
  ].filter(({ minutes }) => minutes > 0);
}

/** De dónde sale el descuento, motivo por motivo y día por día. La suma es siempre el descuento que calculó la base de datos. */
export function cutsOf(person: PayrollEmployee, settings: Payroll["settings"]): Cut[] {
  if (!person.salary || !person.discount || !person.day_rate || !person.hour_rate) return [];
  const fullDay = Math.round(person.day_rate * 60 / person.hour_rate);
  const perMinute = person.salary * 2 / 21.67 / fullDay;
  const time = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
  const storeDay = time(settings.closes) - time(settings.opens) - settings.lunch;
  const cuts = new Map<CutKind, Cut>();
  const add = (kind: CutKind, minutes: number, amount: number, day?: { day: string; at: string | null }) => {
    const cut = cuts.get(kind) ?? { kind, minutes: 0, amount: 0, days: [] };
    cut.minutes += minutes;
    cut.amount = cents(cut.amount + amount);
    if (day) cut.days.push({ ...day, minutes, amount });
    cuts.set(kind, cut);
  };
  const mixed = Boolean(person.remote_days?.length) && person.days.some(({ day }) => !person.remote_days!.includes(day));
  for (const day of person.days) {
    const remote = Boolean(person.remote_days?.includes(day.day));
    // Quien cambió de la tienda a remoto a mitad de quincena: un día vale lo mismo aunque dure distinto.
    const weight = mixed ? fullDay / (remote ? person.remote ?? fullDay : storeDay) : 1;
    for (const { kind, minutes, at } of dayParts(day, remote)) add(kind, minutes, cents(minutes * weight * perMinute), { day: day.day, at });
  }
  if (person.idle) add("idle", person.idle, cents(person.idle * perMinute));
  if (person.covered > 0) add("extra", person.covered, -cents(person.covered * perMinute));
  const list = [...cuts.values()];
  const difference = cents(person.discount - list.reduce((sum, { amount }) => sum + amount, 0));
  // Los centavos del redondeo van a la partida mayor; una diferencia de verdad (el descuento nunca pasa del sueldo) se dice aparte.
  if (Math.abs(difference) >= 2 || (difference !== 0 && list.length === 0)) add("adjust", 0, difference);
  else if (difference !== 0) {
    const biggest = list.reduce((top, cut) => cut.amount > top.amount ? cut : top);
    biggest.amount = cents(biggest.amount + difference);
    if (biggest.days.length) biggest.days[0].amount = cents(biggest.days[0].amount + difference);
  }
  return [...cuts.values()].sort((a, b) => order.indexOf(a.kind) - order.indexOf(b.kind));
}

/** Cómo se le pagó. "cash" es lo que se le entregó en efectivo. */
export type Payment = { method: "cash" | "transfer" | "both" | null; cash: number | null; receipt: string | null };
/** Lo que se le entregó, en renglones. "gap" es lo entregado de más, o de menos si es negativo. */
export function paidParts(payment: Payment, net: number) {
  const cash = payment.cash ?? 0;
  if (payment.method === "cash") return { cash, transfer: 0, gap: cents(cash - net) };
  return { cash, transfer: cents(net - cash), gap: 0 };
}
export const signed = (amount: number) => `${amount < 0 ? "+" : "−"} ${money(Math.abs(amount))}`;
/** "16 al 31 de diciembre de 2026". */
export const periodTitle = (starts: string, ends: string) => `${Number(starts.slice(8))} al ${Number(ends.slice(8))} de ${new Intl.DateTimeFormat("es", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${starts}T00:00:00Z`))}`;
const shortDay = (day: string) => {
  const text = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(",", "");
  return text[0].toUpperCase() + text.slice(1);
};
const marked: Partial<Record<CutKind, string>> = { late: "llegaste a las", lunch: "volviste a las", early: "saliste a las" };

/** Lo que le llega al empleado por WhatsApp, con cada descuento en detalle. */
export function payReport(person: PayrollEmployee, payroll: Payroll, starts: string, debt?: { from_payroll: number; balance: number }, payment?: Payment) {
  const cuts = cutsOf(person, payroll.settings);
  const abono = debt?.from_payroll ?? 0;
  const lines = [
    "*Winkel · Reporte de pago*", "", `Hola, ${person.name.trim().split(/\s+/)[0]}. 👋`, `Quincena del ${periodTitle(starts, payroll.ends)}`, "",
    `💵 Sueldo de la quincena: *${money(person.salary ?? 0)}*`, "",
  ];
  if (cuts.length === 0) lines.push("✅ No tienes descuentos. ¡Buen trabajo!", "");
  else {
    lines.push("📋 *Tus descuentos en detalle*", "");
    for (const cut of cuts) {
      lines.push(`*${cutNames[cut.kind]}*${cut.minutes > 0 ? ` (${hoursText(cut.minutes)})` : ""}: ${signed(cut.amount)}`);
      // Los días antes de empezar son muchos y dicen lo mismo.
      if (cut.kind === "before") lines.push(`   • ${cut.days.length === 1 ? "1 día" : `${cut.days.length} días`}`);
      else for (const { day, minutes, amount, at } of cut.days) lines.push(`   • ${shortDay(day)}: ${at && marked[cut.kind] ? `${marked[cut.kind]} ${clock(at)}, ` : ""}${hoursText(minutes)} (${money(amount)})`);
      lines.push("");
    }
    lines.push(`Total descontado: *${money(person.discount ?? 0)}*`, "");
  }
  if (abono > 0 || debt && debt.balance > 0) {
    lines.push("🧾 *Tu cuenta pendiente con la tienda*");
    if (abono > 0) lines.push(`Tenías pendiente: ${money(debt!.balance + abono)}`, `Se te descontó en este pago: *${signed(abono)}*`);
    lines.push(debt!.balance > 0 ? `Te queda pendiente: *${money(debt!.balance)}*` : "¡Quedó saldada! ✅", "");
  }
  const net = (person.pay ?? 0) - abono;
  lines.push(`💰 *${person.paid_at ? "Total pagado" : "Total a cobrar"}: ${money(net)}*`, "");
  if (person.paid_at && payment?.method) {
    const { cash, transfer, gap } = paidParts(payment, net);
    if (payment.method !== "transfer") lines.push(`💵 Se te entregó en efectivo: *${money(cash)}*`);
    if (payment.method !== "cash") lines.push(`🏦 Se te transfirió: *${money(transfer)}*${payment.receipt ? " (te enviamos el comprobante)" : ""}`);
    if (gap > 0) lines.push(`Incluye ${money(gap)} de más.`);
    if (gap < 0) lines.push(`Queda por entregarte: ${money(-gap)}.`);
    lines.push("");
  }
  if (!person.paid_at && payroll.today < payroll.ends) lines.push(`Este reporte va hasta hoy. La quincena termina el ${shortDay(payroll.ends).toLocaleLowerCase("es")}, y el monto puede cambiar.`, "");
  lines.push("Si algo no está bien, habla con la administración.");
  return lines.join("\n");
}
