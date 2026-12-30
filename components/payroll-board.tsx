"use client";

import Image from "next/image";
import Link from "next/link";
import { useState } from "react";
import { useStaff } from "@/components/admin-shell";
import type { StaffDebt } from "@/components/staff-debts";
import { ConfirmStaffWhatsapp } from "@/components/staff-whatsapp";
import { hoursText, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { money, shortDate } from "@/lib/orders";
import { cutNames, cutNote, cutsOf, draftPayment, paidParts, signed, type CutKind, type IdleSpell, type PayDraft, type Payment } from "@/lib/pay-report";
import { isStaffRole, staffRoleNames } from "@/lib/staff";

/** A quién se le puede enviar su reporte, y a quién ya se le envió. */
export type PayContact = Payment & { /** Un pago guardado sin confirmar. Falta hasta instalar 20261230210000_pay_drafts.sql. */ draft?: PayDraft | null; /** Falta hasta instalar 20261230200000_pay_report_idles.sql. */ idles?: IdleSpell[]; id: string; phone: string | null; sent_at: string | null };

const tones: Record<CutKind, string> = { absent: "red", late: "red", lunch: "pink", early: "amber", no_return: "pink", no_exit: "amber", remote: "blue", short: "amber", idle: "violet", before: "gray", extra: "green", adjust: "gray" };
const initials = (name: string) => name.trim().split(/\s+/).slice(0, 2).map((word) => word[0]).join("").toUpperCase();

/** De dónde sale lo que se le descuenta. Con "days", también qué día fue cada cosa. */
export function PayCuts({ person, settings, debt, days, idles }: { idles?: IdleSpell[]; person: PayrollEmployee; settings: Payroll["settings"]; debt?: StaffDebt; days?: boolean }) {
  const cuts = cutsOf(person, settings, { idles });
  const abono = debt?.from_payroll ?? 0;
  if (cuts.length === 0 && abono <= 0) return <p className="att-note">Sin descuentos en esta quincena ✓</p>;
  return (
    <ul className="pay-cuts">
      {cuts.map((cut) => (
        <li key={cut.kind} data-tone={tones[cut.kind]}>
          <div><span>{cutNames[cut.kind]}{cut.minutes > 0 && <small>{cut.kind === "before" || cut.kind === "absent" ? cut.days.length === 1 ? "1 día" : `${cut.days.length} días` : hoursText(cut.minutes)}</small>}</span><strong>{signed(cut.amount)}</strong></div>
          {days && cutNote(cut, person) && <p>{cutNote(cut, person)}</p>}
          {days && cut.kind !== "before" && cut.days.length > 0 && <ol>{cut.days.map(({ day, amount, why }, index) => <li key={index}><span>{longDay(day)}<small>{why}</small></span>{amount > 0 && <b>{signed(amount)}</b>}</li>)}</ol>}
        </li>
      ))}
      {abono > 0 && <li data-tone="cyan"><div><span>Abono a su deuda<small>{debt!.balance > 0 ? `Le queda ${money(debt!.balance)}` : "Queda saldada"}</small></span><strong>{signed(abono)}</strong></div></li>}
    </ul>
  );
}

/** Cómo se le pagó: efectivo, transferencia, o parte y parte. */
export function PaidWith({ payment, net }: { payment?: Payment; net: number }) {
  if (!payment?.method) return null;
  const { cash, transfer, gap } = paidParts(payment, net);
  return <p className="pay-method">{payment.method !== "transfer" && <span>💵 Efectivo {money(cash)}</span>}{payment.method !== "cash" && <span>🏦 Transferencia {money(transfer)}{payment.receipt ? " · con comprobante" : ""}</span>}{gap > 0 && <span>({money(gap)} de más)</span>}{gap < 0 && <span>(faltan {money(-gap)} por entregar)</span>}</p>;
}

type Props = {
  payroll: Payroll | null; title: string; isCurrent: boolean; debts: StaffDebt[]; contacts: PayContact[] | null; busy: boolean; sending: string; progress: string;
  onConfirmed: () => Promise<void>; onMove: (step: 1 | -1) => void; onOpen: (id: string) => void; onPay: (person: PayrollEmployee) => void; onSend: (people: PayrollEmployee[]) => void;
  /** Confirma los pagos guardados y manda sus desgloses. */ onSettle: (people: PayrollEmployee[]) => void; onDrop: (person: PayrollEmployee) => void;
};

/** La quincena de un vistazo: lo que cobra cada uno, por qué se le descuenta, y su reporte por WhatsApp. */
export default function PayrollBoard({ payroll, title, isCurrent, debts, contacts, busy, sending, progress, onConfirmed, onMove, onOpen, onPay, onSend, onSettle, onDrop }: Props) {
  const staff = useStaff();
  const [confirming, setConfirming] = useState("");
  const people = payroll?.employees ?? [];
  const debtOf = (id: string) => debts.find((debt) => debt.id === id);
  const abono = (person: PayrollEmployee) => debtOf(person.id)?.from_payroll ?? 0;
  const record = (id: string) => contacts?.find((item) => item.id === id);
  const contact = (id: string) => contacts?.find((item) => item.id === id && item.phone);
  const paidPeople = people.filter((person) => person.salary !== null);
  const reachable = paidPeople.filter((person) => person.id !== staff.id && contact(person.id));
  const draftOf = (person: PayrollEmployee) => person.paid_at ? null : record(person.id)?.draft;
  const drafted = paidPeople.filter(draftOf);
  const totals = [
    { label: "Total a pagar", value: money(people.reduce((sum, person) => sum + (person.pay ?? 0) - abono(person), 0)), tone: "green" },
    { label: "Sueldos", value: money(people.reduce((sum, person) => sum + (person.salary ?? 0), 0)), tone: "blue" },
    { label: "Descuentos", value: money(people.reduce((sum, person) => sum + (person.discount ?? 0), 0)), tone: "red" },
    { label: "Abonos a deudas", value: money(people.reduce((sum, person) => sum + abono(person), 0)), tone: "cyan" },
    { label: "Ya pagados", value: `${paidPeople.filter((person) => person.paid_at).length} de ${paidPeople.length}`, tone: "violet" },
    { label: "Reportes enviados", value: `${paidPeople.filter((person) => contact(person.id)?.sent_at).length} de ${paidPeople.length}`, tone: "pink" },
  ];

  return (
    <section className="att-board pay-board" aria-label="Nómina de la quincena">
      <header>
        <button type="button" onClick={() => onMove(-1)}>‹ Anterior</button>
        <div><h2>Quincena del {title}</h2></div>
        <button type="button" disabled={isCurrent} onClick={() => onMove(1)}>Siguiente ›</button>
      </header>
      {!payroll && <p className="att-note">Cargando…</p>}
      {payroll && (
        <>
          <ul className="pay-totals">{totals.map(({ label, value, tone }) => <li key={label} data-tone={tone}><span>{label}</span><strong>{value}</strong></li>)}</ul>
          {drafted.length > 0 && (
            <div className="pay-send-all">
              <p><strong>{drafted.length === 1 ? "1 pago guardado, listo para enviar" : `${drafted.length} pagos guardados, listos para enviar`}</strong><span>Suman {money(drafted.reduce((sum, person) => sum + draftOf(person)!.net, 0))}. Todavía no están confirmados ni les ha llegado nada.</span></p>
              <button type="button" className="pay-whatsapp" disabled={busy || Boolean(sending)} onClick={() => onSettle(drafted)}>{progress || (drafted.length === 1 ? "Confirmar y enviar" : "Confirmar y enviar todos juntos")}</button>
            </div>
          )}
          {contacts && drafted.length === 0 && reachable.length > 0 && (
            <div className="pay-send-all">
              <p><strong>Reportes por WhatsApp</strong><span>Cada empleado recibe el suyo en una imagen y por escrito, con todos sus descuentos en detalle.</span></p>
              <button type="button" className="pay-whatsapp" disabled={busy || Boolean(sending)} onClick={() => onSend(reachable)}>{progress || "Enviar a todos por WhatsApp"}</button>
            </div>
          )}
          <div className="att-people">
            {people.map((person) => {
              const draft = draftOf(person);
              const net = (person.pay ?? 0) - abono(person) - (draft?.debt ?? 0);
              const changed = Boolean(draft && Math.round(net * 100) !== Math.round(draft.net * 100));
              const reach = contact(person.id);
              return (
                <article key={person.id} data-tone={person.salary === null ? "gray" : person.paid_at ? "green" : changed ? "amber" : draft ? "cyan" : "violet"}>
                  <header>
                    <span className="att-face">{person.face_photo ? <Image src={person.face_photo} alt="" width={60} height={60} unoptimized /> : initials(person.name)}</span>
                    <h3>{person.name}<small>{isStaffRole(person.role) ? staffRoleNames[person.role] : "Sin acceso"}{person.remote ? ` · Remoto, ${hoursText(person.remote)} al día` : ""}</small></h3>
                    {person.salary !== null && <span className="att-state"><i aria-hidden="true" />{person.paid_at ? "Pagado" : changed ? "Revisar" : draft ? "Listo para enviar" : "Por pagar"}</span>}
                  </header>
                  {person.salary === null ? <p className="att-note">Todavía no tiene sueldo. <Link href="/admin/empleados">Poner sueldo</Link></p> : (
                    <>
                      <div className="pay-net"><span>{person.paid_at ? "Se le pagó" : "A pagar"}</span><strong className={net < 0 ? "is-negative" : undefined}>{money(net)}</strong><small>Sueldo {money(person.salary)}{person.worked > 0 && ` · Trabajó ${hoursText(person.worked)}`}</small>
                        <b className="pay-bar" aria-hidden="true"><i style={{ width: `${Math.max(0, Math.min(100, net / person.salary * 100))}%` }} /></b>
                      </div>
                      <PayCuts person={person} settings={payroll.settings} debt={debtOf(person.id)} />
                      {person.paid_at && <PaidWith payment={record(person.id)} net={net} />}
                      {draft && !changed && <PaidWith payment={draftPayment(draft)} net={net} />}
                      {draft && !changed && draft.method !== "cash" && !draft.receipt && <p className="att-note">Falta la foto del comprobante. Si la tienes, súbela en Cambiar.</p>}
                      {draft && draft.debt > 0 && <p className="att-note">Al confirmar se le descontarán {money(draft.debt)} de su cuenta pendiente.</p>}
                      {changed && <p className="att-note">Su cuenta cambió desde que lo guardaste: antes cobraba {money(draft!.net)}. Ábrelo y guárdalo otra vez.</p>}
                      {!draft && !person.paid_at && abono(person) <= 0 && (debtOf(person.id)?.balance ?? 0) > 0 && <p className="att-note">Tiene {money(debtOf(person.id)!.balance)} pendientes. Al pagarle eliges cuánto descontarle.</p>}
                    </>
                  )}
                  <footer>
                    <button type="button" onClick={() => onOpen(person.id)}>Ver detalle</button>
                    {person.salary !== null && person.id !== staff.id && <button type="button" disabled={busy} onClick={() => onPay(person)}>{person.paid_at ? "Deshacer pago" : draft ? "Cambiar" : "Pagar"}</button>}
                    {draft && <button type="button" disabled={busy || Boolean(sending)} onClick={() => onDrop(person)}>Quitar lo guardado</button>}
                    {draft && !changed && <button type="button" className="pay-whatsapp" disabled={busy || Boolean(sending)} onClick={() => onSettle([person])}>{sending === person.id ? "Enviando…" : "Confirmar y enviar"}</button>}
                    {person.salary !== null && person.id !== staff.id && !draft && reach && <button type="button" className="pay-whatsapp" disabled={busy || Boolean(sending)} onClick={() => onSend([person])}>{sending === person.id ? "Enviando…" : reach.sent_at ? "Enviar otra vez" : "Enviar por WhatsApp"}</button>}
                    {person.salary !== null && person.id !== staff.id && contacts && (reach?.sent_at ? <small>✓ Reporte enviado el {shortDate(reach.sent_at)}</small> : !reach && (confirming === person.id
                      ? <ConfirmStaffWhatsapp account={person.id} onDone={async () => { await onConfirmed(); setConfirming(""); }} />
                      : <button type="button" className="pay-whatsapp" onClick={() => setConfirming(person.id)}>Confirmar su WhatsApp</button>))}
                  </footer>
                </article>
              );
            })}
            {people.length === 0 && <p className="att-note">No hay empleados.</p>}
          </div>
        </>
      )}
    </section>
  );
}
