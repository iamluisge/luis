import { readFile } from "node:fs/promises";
import { join } from "node:path";
import type { ReactNode } from "react";
import { ImageResponse } from "next/og";
import { hoursText, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { money } from "@/lib/orders";
import { cutNames, cutNote, cutsOf, paidParts, periodTitle, shortDay, signed, type CutKind, type IdleSpell, type Payment } from "@/lib/pay-report";

const width = 1080;
const side = 52;
const inner = width - side * 2;
/** Los renglones que ocupa una explicación. Se cuenta con holgura: si sobra, solo queda aire. */
const linesOf = (text: string) => {
  let lines = 1, used = 0;
  for (const word of text.split(" ")) {
    if (used && used + 1 + word.length > 76) { lines += 1; used = 0; }
    used += (used ? 1 : 0) + word.length;
  }
  return lines;
};
const lights: Record<CutKind, string> = { absent: "#ff5a72", late: "#ff5a72", lunch: "#ff6bd0", early: "#ffb52e", no_return: "#ff6bd0", no_exit: "#ffb52e", remote: "#5e9bff", short: "#ffb52e", idle: "#c08bff", before: "#a9a7c9", extra: "#2ff08a", adjust: "#a9a7c9" };
/** La letra no trae los espacios finos que pone el formato de las horas. */
const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");

/** El reporte de pago como imagen (solo en el servidor): lo mismo que dice el mensaje escrito. Cada parte tiene su altura fija, porque la imagen la necesita de antemano. */
export async function payReportPhoto(person: PayrollEmployee, payroll: Payroll, starts: string, debt?: { from_payroll: number; balance: number }, payment?: Payment, idles?: IdleSpell[]) {
  const file = (...path: string[]) => readFile(join(process.cwd(), "public", ...path));
  const [logo, medium, heavy] = await Promise.all([file("winkel-logo-blanco.svg"), file("letras", "outfit-500.ttf"), file("letras", "outfit-800.ttf")]);
  const cuts = cutsOf(person, payroll.settings, { you: true, idles });
  const abono = debt?.from_payroll ?? 0;
  const salary = person.salary ?? 0;
  const net = (person.pay ?? 0) - abono;
  const parts: { height: number; view: ReactNode }[] = [];
  const add = (height: number, view: ReactNode) => parts.push({ height, view });
  const row = (label: string, value: string, light = "#fff") => <div key={label} style={{ height: 52, display: "flex", alignItems: "center", justifyContent: "space-between", fontSize: 29 }}><div style={{ color: "#dcd8ec" }}>{label}</div><div style={{ color: light, fontWeight: 800 }}>{plain(value)}</div></div>;
  const panel = (title: string, light: string, rows: ReactNode[]) => add(rows.length * 52 + 104, (
    <div style={{ height: rows.length * 52 + 104, padding: "20px 30px", display: "flex", flexDirection: "column", borderRadius: 32, border: `2px solid ${light}88`, background: `linear-gradient(120deg, ${light}3d, #12101f 75%)` }}>
      <div style={{ height: 56, display: "flex", alignItems: "center", color: light, fontSize: 32, fontWeight: 800 }}>{title}</div>{rows}
    </div>
  ));
  const tile = (label: string, value: string, from: string, to: string) => <div style={{ width: (inner - 32) / 3, height: 136, padding: "22px 24px", display: "flex", flexDirection: "column", justifyContent: "space-between", borderRadius: 30, background: `linear-gradient(150deg, ${from}, ${to})` }}><div style={{ fontSize: 25 }}>{label}</div><div style={{ fontSize: 34, fontWeight: 800 }}>{plain(value)}</div></div>;

  add(96, (
    <div style={{ height: 96, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/svg+xml;base64,${logo.toString("base64")}`} alt="" width={247} height={80} />
      <div style={{ padding: "14px 28px", display: "flex", borderRadius: 99, border: "2px solid #c08bff", background: "#6d28d980", fontSize: 26, fontWeight: 800 }}>REPORTE DE PAGO</div>
    </div>
  ));
  add(116, (
    <div style={{ height: 116, display: "flex", flexDirection: "column", justifyContent: "center" }}>
      <div style={{ width: inner, height: 62, display: "block", overflow: "hidden", textOverflow: "ellipsis", whiteSpace: "nowrap", fontSize: 50, fontWeight: 800 }}>{person.name}</div>
      <div style={{ height: 42, display: "flex", color: "#cfcbe2", fontSize: 30 }}>{`Quincena del ${periodTitle(starts, payroll.ends)}`}</div>
    </div>
  ));
  const share = salary > 0 ? Math.max(0, Math.min(1, net / salary)) : 0;
  add(296, (
    <div style={{ height: 296, padding: "32px 38px", display: "flex", flexDirection: "column", justifyContent: "space-between", borderRadius: 42, border: "2px solid #2ff08a", background: "linear-gradient(130deg, #0fa958, #0a6b3a 55%, #06331d)" }}>
      <div style={{ display: "flex", fontSize: 31 }}>{person.paid_at ? "Total pagado" : "Total a cobrar"}</div>
      <div style={{ display: "flex", fontSize: 106, fontWeight: 800, letterSpacing: -3, lineHeight: 1 }}>{plain(money(net))}</div>
      <div style={{ width: inner - 80, height: 18, display: "flex", borderRadius: 18, overflow: "hidden", background: "#ff5a72" }}><div style={{ width: `${share * 100}%`, height: 18, background: "linear-gradient(90deg, #2ff08a, #d6ffe8)" }} /></div>
    </div>
  ));
  add(136, <div style={{ display: "flex", justifyContent: "space-between" }}>{tile("Sueldo", money(salary), "#2f6bff", "#12318c")}{tile("Descuentos", money(person.discount ?? 0), "#e0143a", "#6b0a1f")}{tile("Cuenta pendiente", money(debt?.balance ?? 0), "#d0179a", "#5e0a45")}</div>);

  if (cuts.length === 0) add(124, <div style={{ height: 124, padding: "0 34px", display: "flex", alignItems: "center", gap: 24, borderRadius: 32, border: "2px solid #2ff08a88", background: "linear-gradient(120deg, #2ff08a3d, #12101f 80%)" }}><svg width="54" height="54" viewBox="0 0 24 24" fill="none" stroke="#2ff08a" strokeWidth="2.6" strokeLinecap="round" strokeLinejoin="round"><path d="M4 13l5 5L20 6" /></svg><div style={{ display: "flex", fontSize: 34, fontWeight: 800 }}>No tienes descuentos. ¡Buen trabajo!</div></div>);
  else {
    add(50, <div style={{ height: 50, display: "flex", alignItems: "flex-end", fontSize: 36, fontWeight: 800 }}>Tus descuentos en detalle</div>);
    for (const cut of cuts) {
      const light = lights[cut.kind];
      const days = cut.kind === "before" ? [] : cut.days;
      const note = cutNote(cut, person, true);
      const tall = days.map(({ why }) => 66 + linesOf(why) * 32);
      const height = 92 + (note ? linesOf(note) * 32 + 16 : 0) + (days.length ? tall.reduce((sum, size) => sum + size + 12, 8) : 0);
      const amount = cut.kind === "before" || cut.kind === "absent" ? cut.days.length === 1 ? "1 día" : `${cut.days.length} días` : cut.minutes > 0 ? hoursText(cut.minutes) : "";
      add(height, (
        <div style={{ height, display: "flex", borderRadius: 28, overflow: "hidden", background: `linear-gradient(100deg, ${light}42, #14111f 90%)` }}>
          <div style={{ width: 10, height, background: light }} />
          <div style={{ width: inner - 10, padding: "0 20px", display: "flex", flexDirection: "column" }}>
            <div style={{ height: 92, display: "flex", alignItems: "center", justifyContent: "space-between" }}>
              <div style={{ display: "flex", flexDirection: "column" }}><div style={{ display: "flex", fontSize: 30, fontWeight: 800 }}>{cutNames[cut.kind]}</div>{amount && <div style={{ display: "flex", color: "#dcd8ec", fontSize: 24 }}>{amount}</div>}</div>
              <div style={{ display: "flex", color: light, fontSize: 34, fontWeight: 800 }}>{plain(signed(cut.amount))}</div>
            </div>
            {note && <div style={{ width: inner - 50, height: linesOf(note) * 32 + 16, display: "block", color: "#f0edfa", fontSize: 24, lineHeight: "32px" }}>{plain(note)}</div>}
            {days.map(({ day, amount: price, why }, index) => (
              <div key={index} style={{ width: inner - 50, height: tall[index], marginBottom: 12, padding: "12px 20px", display: "flex", flexDirection: "column", borderRadius: 20, background: "#ffffff14" }}>
                <div style={{ height: 38, display: "flex", justifyContent: "space-between", fontSize: 27, fontWeight: 800 }}><div>{shortDay(day)}</div>{price > 0 && <div>{plain(money(price))}</div>}</div>
                <div style={{ width: inner - 90, display: "block", color: "#e6e3f3", fontSize: 24, lineHeight: "32px" }}>{plain(why)}</div>
              </div>
            ))}
          </div>
        </div>
      ));
    }
  }
  if (abono > 0 || debt && debt.balance > 0) panel("Tu cuenta pendiente con la tienda", "#ff6bd0", [
    ...(abono > 0 ? [row("Tenías pendiente", money(debt!.balance + abono)), row("Se te descontó en este pago", signed(abono), "#ff9be0")] : []),
    row("Te queda pendiente", debt!.balance > 0 ? money(debt!.balance) : "Saldada", debt!.balance > 0 ? "#fff" : "#2ff08a"),
  ]);
  if (person.paid_at && payment?.method) {
    const { cash, transfer, gap } = paidParts(payment, net);
    panel("Cómo se te pagó", "#33e1ff", [
      ...(payment.method !== "transfer" ? [row("En efectivo", money(cash))] : []),
      ...(payment.method !== "cash" ? [row("Por transferencia", money(transfer))] : []),
      ...(gap > 0 ? [row("De más", money(gap))] : gap < 0 ? [row("Queda por entregarte", money(-gap), "#ffb52e")] : []),
    ]);
  }
  add(76, (
    <div style={{ height: 76, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", color: "#cfcbe2", fontSize: 25 }}>
      {!person.paid_at && payroll.today < payroll.ends && <div style={{ display: "flex" }}>{`Va hasta hoy. La quincena termina el ${shortDay(payroll.ends).toLocaleLowerCase("es")}, y el monto puede cambiar.`}</div>}
      <div style={{ display: "flex" }}>Si algo no está bien, habla con la administración.</div>
    </div>
  ));

  const gap = 20;
  const height = Math.ceil(parts.reduce((sum, part) => sum + part.height, 0) + gap * (parts.length - 1) + side * 2);
  const response = new ImageResponse(
    <div style={{ width, height, padding: side, display: "flex", flexDirection: "column", gap, color: "#fff", fontFamily: "Outfit", fontWeight: 500, backgroundColor: "#0a0814", backgroundImage: "radial-gradient(circle at 0 0, #7a1038 0, transparent 760px), radial-gradient(circle at 1080px 200px, #3b1fa8 0, transparent 820px)" }}>
      {parts.map(({ height: tall, view }, index) => <div key={index} style={{ width: inner, height: tall, flexShrink: 0, display: "flex", flexDirection: "column" }}>{view}</div>)}
    </div>,
    { width, height, fonts: [{ name: "Outfit", data: medium, weight: 500 }, { name: "Outfit", data: heavy, weight: 800 }] },
  );
  return response.arrayBuffer();
}
