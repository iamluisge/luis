import { clock, hoursText, type AttendanceDay, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { money } from "@/lib/orders";

export type CutKind = "absent" | "late" | "lunch" | "early" | "no_return" | "no_exit" | "remote" | "short" | "idle" | "before" | "extra" | "adjust";
/** Un motivo del descuento. "amount" es negativo cuando es a su favor, como las horas extra que reponen. */
export type Cut = { kind: CutKind; minutes: number; amount: number; days: { day: string; minutes: number; amount: number; /** Qué pasó ese día, dicho al empleado o de él. */ why: string }[] };
/** Un rato sin actividad que se descuenta. */
export type IdleSpell = { day: string; since: string; until: string; minutes: number; /** Contestó, pero su justificación no se aceptó. */ rejected: boolean };
/** "you": se le habla al empleado; si no, se habla de él. */
type Told = { you?: boolean; idles?: IdleSpell[] };

export const cutNames: Record<CutKind, string> = {
  absent: "Faltas", late: "Llegadas tarde", lunch: "Almuerzo pasado de la hora", early: "Salidas antes de la hora", no_return: "Días sin marcar el regreso del almuerzo", no_exit: "Días sin marcar la salida",
  remote: "Horas remotas sin completar", short: "Horas sin completar", idle: "Tiempo sin actividad en el sistema", before: "Días antes de empezar a trabajar", extra: "Horas extra que repusieron", adjust: "Ajuste al sueldo de la quincena",
};
const order: CutKind[] = ["absent", "late", "lunch", "early", "no_return", "no_exit", "remote", "short", "idle", "before", "extra", "adjust"];
const cents = (amount: number) => Math.round(amount * 100) / 100;

/** Los minutos que le faltaron un día, repartidos por motivo. */
function dayParts(day: AttendanceDay, remote: boolean): { kind: CutKind; minutes: number }[] {
  if (day.missing <= 0) return [];
  if (day.state === "not_hired") return [{ kind: "before", minutes: day.missing }];
  if (day.state === "absent") return [{ kind: "absent", minutes: day.missing }];
  if (remote) return [{ kind: "remote", minutes: day.missing }];
  let left = day.missing;
  const take = (kind: CutKind, minutes: number) => {
    const taken = Math.min(left, minutes);
    left -= taken;
    return { kind, minutes: taken };
  };
  return [
    take("late", day.late), take("lunch", day.lunch_over), take("early", day.early),
    take(day.state === "no_return" ? "no_return" : day.state === "no_exit" ? "no_exit" : "short", left),
  ].filter(({ minutes }) => minutes > 0);
}

const plusMinutes = (date: string, minutes: number) => clock(new Date(Math.round(Date.parse(date) / 60_000 + minutes) * 60_000).toISOString());
/** Qué pasó ese día, con las horas que marcó y la que le tocaba. */
function whyOf(kind: CutKind, day: AttendanceDay, minutes: number, remote: boolean, settings: Payroll["settings"], you = false) {
  const say = (mine: string, theirs: string) => you ? mine : theirs;
  const time = hoursText(minutes);
  const came = day.came_at ? `${say("Entraste", "Entró")} a las ${clock(day.came_at)}` : "";
  if (kind === "absent") return remote
    ? `${say("Faltaste", "Faltó")}: ese día no ${say("trabajaste", "trabajó")} en el sistema. Se descuenta el día completo, ${time}.`
    : `${say("Faltaste", "Faltó")}: ese día no ${say("marcaste", "marcó")} la entrada. Se descuenta el día completo, ${time}.`;
  if (kind === "late") return `${say("Llegaste", "Llegó")} a las ${clock(day.came_at!)} y la entrada es a las ${clock(`${day.day}T${settings.opens}:00-04:00`)}: ${time} tarde.`;
  if (kind === "lunch") return `${say("Saliste", "Salió")} a almorzar a las ${clock(day.lunch_out_at!)} y ${say("volviste", "volvió")} a las ${clock(day.lunch_in_at!)} El almuerzo es de ${hoursText(settings.lunch)}: ${say("te pasaste", "se pasó")} ${time}.`;
  if (kind === "early") return `${say("Saliste", "Salió")} a las ${clock(day.left_at!)} y la salida era a las ${plusMinutes(day.left_at!, day.early)}: ${time} antes.`;
  if (kind === "no_return") return `${say("Saliste", "Salió")} a almorzar a las ${clock(day.lunch_out_at!)} y no ${say("marcaste", "marcó")} el regreso. Desde esa hora no se pudo contar el tiempo: se descuentan ${time}.`;
  if (kind === "no_exit") return `${came}, pero no ${say("marcaste", "marcó")} la salida. ${day.lunch_out_at ? `Solo se pudo contar hasta las ${clock(day.lunch_out_at)}, cuando ${say("saliste", "salió")} a almorzar` : "No se pudo contar el tiempo trabajado"}: se descuentan ${time}.`;
  if (kind === "remote") return `${say("Trabajaste", "Trabajó")} ${hoursText(day.worked)} de las ${hoursText(day.worked + day.missing)} que tocaban ese día: faltaron ${time}.`;
  return `${came}${day.left_at ? ` y ${say("saliste", "salió")} a las ${clock(day.left_at)}` : ""}. Para completar el día faltaron ${time}.`;
}

/** De dónde sale el descuento, motivo por motivo y día por día. La suma es siempre el descuento que calculó la base de datos. */
export function cutsOf(person: PayrollEmployee, settings: Payroll["settings"], { you, idles = [] }: Told = {}): Cut[] {
  if (!person.salary || !person.discount || !person.day_rate || !person.hour_rate) return [];
  const fullDay = Math.round(person.day_rate * 60 / person.hour_rate);
  const perMinute = person.salary * 2 / 21.67 / fullDay;
  const time = (text: string) => Number(text.slice(0, 2)) * 60 + Number(text.slice(3, 5));
  const storeDay = time(settings.closes) - time(settings.opens) - settings.lunch;
  const cuts = new Map<CutKind, Cut>();
  const add = (kind: CutKind, minutes: number, amount: number, day?: { day: string; why: string }) => {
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
    for (const { kind, minutes } of dayParts(day, remote)) add(kind, minutes, cents(minutes * weight * perMinute), { day: day.day, why: whyOf(kind, day, minutes, remote, settings, you) });
  }
  if (person.idle) {
    const spells = idles.filter(({ day }) => person.days.some((item) => item.day === day && ["present", "working", "lunch"].includes(item.state)));
    // En una quincena ya pagada los ratos pudieron cambiar después: solo se detallan si suman lo mismo.
    if (spells.reduce((sum, { minutes }) => sum + minutes, 0) === person.idle) {
      for (const { day, since, until, minutes, rejected } of spells) add("idle", minutes, cents(minutes * perMinute), { day, why: `Desde las ${clock(since)} hasta las ${clock(until)} no hubo trabajo en el sistema, ${rejected ? `y ${you ? "tu" : "su"} justificación no fue aceptada` : `y no ${you ? "respondiste" : "respondió"} cuando Winky preguntó`}: ${hoursText(minutes)}.` });
    } else add("idle", person.idle, cents(person.idle * perMinute));
  }
  if (person.covered > 0) add("extra", person.covered, -cents(person.covered * perMinute));
  const extra = cuts.get("extra");
  // Lo que hizo de más cada día, sin monto: puede ser más de lo que hacía falta reponer.
  if (extra) for (const day of person.days) if (day.extra > 0) extra.days.push({ day: day.day, minutes: day.extra, amount: 0, why: `${you ? "Hiciste" : "Hizo"} ${hoursText(day.extra)} extra${day.left_at && !person.remote_days?.includes(day.day) ? `: ${you ? "saliste" : "salió"} a las ${clock(day.left_at)}` : ""}.` });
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
/** Un pago preparado que todavía no se ha confirmado. En efectivo, sin "cash" es lo exacto. "net": lo que iba a cobrar al guardarlo, ya con "debt" descontado. */
export type PayDraft = { method: "cash" | "transfer" | "both"; cash: number | null; receipt: string | null; debt: number; net: number; saved_at: string };
/** Lo guardado como quedaría al pagarle. */
export const draftPayment = ({ method, cash, receipt, net }: PayDraft): Payment => ({ method, cash: method === "cash" ? cash ?? Math.max(0, net) : cash, receipt });
/** Lo que se le entregó, en renglones. "gap" es lo entregado de más, o de menos si es negativo. */
export function paidParts(payment: Payment, net: number) {
  const cash = payment.cash ?? 0;
  if (payment.method === "cash") return { cash, transfer: 0, gap: cents(cash - net) };
  return { cash, transfer: cents(net - cash), gap: 0 };
}
export const signed = (amount: number) => `${amount < 0 ? "+" : "−"} ${money(Math.abs(amount))}`;
/** "16 al 31 de diciembre de 2026". */
export const periodTitle = (starts: string, ends: string) => `${Number(starts.slice(8))} al ${Number(ends.slice(8))} de ${new Intl.DateTimeFormat("es", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${starts}T00:00:00Z`))}`;
export const shortDay = (day: string) => {
  const text = new Intl.DateTimeFormat("es", { weekday: "long", day: "numeric", timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`)).replace(",", "");
  return text[0].toUpperCase() + text.slice(1);
};
/** Una explicación que vale para todo el motivo, y no para un día. */
export const cutNote = (cut: Cut, person: PayrollEmployee, you = false) => cut.kind === "before"
  ? `${you ? "Empezaste" : "Empezó"} a trabajar${person.hired_on ? ` el ${shortDay(person.hired_on).toLocaleLowerCase("es")}` : " después"}. ${cut.days.length === 1 ? "Se descuenta el día laborable anterior" : `Se descuentan los ${cut.days.length} días laborables anteriores`} de esta quincena.`
  : cut.kind === "idle" && cut.days.length === 0 ? `Ratos sin trabajar en el sistema en los que no ${you ? "respondiste" : "respondió"} cuando Winky preguntó.`
  : cut.kind === "adjust" ? "El descuento nunca pasa del sueldo de la quincena." : "";

/** Lo que le llega al empleado por WhatsApp, con cada descuento en detalle. */
export function payReport(person: PayrollEmployee, payroll: Payroll, starts: string, debt?: { from_payroll: number; balance: number }, payment?: Payment, idles?: IdleSpell[]) {
  const cuts = cutsOf(person, payroll.settings, { you: true, idles });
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
      const note = cutNote(cut, person, true);
      if (note) lines.push(note);
      if (cut.kind !== "before") for (const { day, amount, why } of cut.days) lines.push(`• *${shortDay(day)}*${amount > 0 ? ` (${money(amount)})` : ""}: ${why}`);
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
