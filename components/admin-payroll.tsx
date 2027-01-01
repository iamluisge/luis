"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import PayDialog, { type PayOrder } from "@/components/pay-dialog";
import PayrollBoard, { PaidWith, PayCuts, type PayContact } from "@/components/payroll-board";
import StaffDebts, { type StaffDebt } from "@/components/staff-debts";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { clockField, dayStates, faultsText, hoursText, marksText, missingDatabase, movePeriod, needsDatabase, periodStart, storeToday, type AttendanceDay, dayMarks, type DayMark, type Payroll, type PayrollEmployee } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { payReceiptBucket, uploadPayReceipt } from "@/lib/payments";
import { draftPayment, payReport } from "@/lib/pay-report";
import { newId } from "@/lib/new-id";
import ProofPhoto from "@/components/proof-photo";

const errors: Record<string, string> = {
  OWN_ACCOUNT: "No puedes cambiar tus propias horas ni tu propio pago.",
  INVALID_HOURS: "Revisa las horas: cada registro va después del anterior, y el día no puede ser futuro.",
  PERIOD_PAID: "Esa quincena ya está pagada. Deshaz el pago para corregirla.",
  INVALID_PAYMENT: "Revisa el monto en efectivo.",
  MORE_THAN_OWED: "El descuento es mayor que lo que debe.",
  MORE_THAN_PAY: "El descuento es mayor que lo que va a cobrar.",
  INVALID_SALARY: "Ponle primero el sueldo en Empleados.",
};
type Photos = Partial<Record<DayMark, string | null>>;

export default function AdminPayroll() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const isAdmin = staff.role === "admin";
  const [starts, setStarts] = useState(() => periodStart(storeToday()));
  const [payroll, setPayroll] = useState<Payroll | null>(null);
  /** Lo que deben los empleados. Falta hasta instalar 20261230060000_staff_debts.sql. */
  const [debts, setDebts] = useState<{ starts: string; list: StaffDebt[] } | null>(null);
  /** Quién tiene WhatsApp para recibir su reporte. Falta hasta instalar 20261230190000_pay_reports.sql. */
  const [contacts, setContacts] = useState<{ starts: string; list: PayContact[] } | null>(null);
  const [sending, setSending] = useState("");
  const [progress, setProgress] = useState("");
  const [payingId, setPayingId] = useState("");
  const [openId, setOpenId] = useState("");
  const [day, setDay] = useState<AttendanceDay | null>(null);
  const [photos, setPhotos] = useState<Photos | null>(null);
  const [signature, setSignature] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef(0);

  const load = useCallback(async () => {
    if (!supabase || !isAdmin) return;
    const request = ++lastRequest.current;
    const [{ data, error }, owed, reports] = await Promise.all([supabase.rpc("admin_payroll", { p_starts: starts }), supabase.rpc("admin_staff_debts", { p_starts: starts }), supabase.rpc("admin_pay_reports", { p_starts: starts })]);
    if (request !== lastRequest.current) return;
    if (error) {
      reportBackground("No se pudo cargar la nómina.", error);
      return setErrorMessage(needsDatabase(error) ? missingDatabase : "No se pudo cargar la nómina. Recarga la página.");
    }
    // Sin las deudas, "A pagar" saldría sin el abono descontado: se avisa.
    if (owed.error) {
      reportBackground("No se pudieron cargar las deudas de los empleados.", owed.error);
      setErrorMessage(needsDatabase(owed.error) ? "Falta un paso: ejecuta en Supabase el código de deudas de empleados." : "No se pudieron cargar las deudas de los empleados. Recarga la página antes de pagar.");
    }
    setDebts(owed.error ? null : { starts, list: owed.data as StaffDebt[] });
    if (reports.error) reportBackground("No se pudo saber a quién se le envió su reporte.", reports.error);
    if (reports.error && needsDatabase(reports.error)) setErrorMessage("Falta un paso: ejecuta en Supabase el código de reportes de pago para poder pagar y enviar los desgloses.");
    setContacts(reports.error ? null : { starts, list: reports.data as PayContact[] });
    setPayroll(data as Payroll);
  }, [isAdmin, starts, supabase]);

  useEffect(() => void load(), [load]);
  useLive(["staff"], load, { on: isAdmin && !busy, gap: 5 });

  if (!isAdmin) return <p>Solo la administración puede ver la nómina.</p>;

  const person = payroll?.employees.find((employee) => employee.id === openId);
  const current = periodStart(storeToday());
  /** Lo que se le descuenta de su deuda en esta quincena. */
  const abono = (employee: PayrollEmployee) => debts?.starts === starts ? debts.list.find(({ id }) => id === employee.id)?.from_payroll ?? 0 : 0;
  const net = (employee: PayrollEmployee) => (employee.pay ?? 0) - abono(employee);

  /** Cómo se le pagó y si tiene WhatsApp. */
  const record = (id: string) => contacts?.starts === starts ? contacts.list.find((item) => item.id === id) : undefined;
  const paying = payroll?.employees.find(({ id }) => id === payingId);

  function move(step: 1 | -1) {
    setPayroll(null);
    setNotice("");
    setErrorMessage("");
    setStarts(movePeriod(starts, step));
  }

  function explain(error: { message: string; code?: string }) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo guardar el cambio de nómina.", error);
    return known ? errors[known] : needsDatabase(error) ? "Falta un paso: ejecuta en Supabase el código de pagos guardados." : "No se pudo guardar. Inténtalo otra vez.";
  }

  async function send(name: string, values: Record<string, unknown>, done: string) {
    if (!supabase) return false;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc(name, values);
    setBusy(false);
    if (error) {
      setErrorMessage(explain(error));
      return false;
    }
    setNotice(done);
    await load();
    return true;
  }

  /** Pagar abre su ventana; deshacer solo pregunta. */
  async function pay(employee: PayrollEmployee) {
    setNotice("");
    setErrorMessage("");
    if (!employee.paid_at) return setPayingId(employee.id);
    if (!await askConfirm({ kind: "undo", title: `¿Deshacer el pago de ${employee.name}?`, amount: money(net(employee)), text: "La cuenta volverá a calcularse con lo que diga su asistencia, y lo que se le descontó de su cuenta pendiente al pagarle volverá a quedar pendiente.", confirm: "Deshacer pago" })) return;
    await send("admin_undo_pay", { p_account: employee.id, p_starts: starts }, "Pago deshecho.");
  }

  /** "later": lo deja listo, sin confirmarlo ni enviarle nada. */
  async function savePay(employee: PayrollEmployee, order: PayOrder, later = false) {
    setBusy(true);
    setErrorMessage("");
    let receipt = order.saved;
    try {
      if (order.receipt) receipt = await uploadPayReceipt(order.receipt);
    } catch (cause) {
      setBusy(false);
      return setErrorMessage(cause instanceof Error ? cause.message : "No se pudo subir la foto. Inténtalo otra vez.");
    }
    if (later) {
      if (await send("admin_save_pay", { p_account: employee.id, p_starts: starts, p_method: order.method, p_cash: order.exact ? null : order.cash, p_receipt: receipt, p_debt: order.debt, p_net: order.net }, `✓ El pago de ${employee.name} quedó guardado. Cuando termines con todos, pulsa «Confirmar y enviar todos juntos».`)) setPayingId("");
      return;
    }
    const saved = await send("admin_pay_staff", { p_account: employee.id, p_starts: starts, p_method: order.method, p_cash: order.cash, p_receipt: receipt, p_debt: order.debt, p_debt_id: order.debtId }, `Pago de ${employee.name} guardado.`);
    if (!saved) return;
    setPayingId("");
    // Al pagarle, le llega solo el desglose de lo que cobró y lo que se le descontó.
    if (record(employee.id)?.phone) await deliver([employee], true);
    else setErrorMessage(`A ${employee.name} no le llegó el desglose: no tiene un WhatsApp confirmado. Confírmalo en su cuadro y pulsa «Enviar por WhatsApp».`);
  }

  /** Lo que cobra con el abono guardado descontado. */
  const draftNet = (employee: PayrollEmployee) => Math.round((net(employee) - (record(employee.id)?.draft?.debt ?? 0)) * 100) / 100;

  /** Confirma los pagos guardados, uno por uno, y les manda su desglose. Al que le cambió la cuenta lo deja para revisarlo. */
  async function settle(people: PayrollEmployee[]) {
    if (!supabase || sending || busy || !payroll) return;
    const ready = people.filter((employee) => { const draft = record(employee.id)?.draft; return draft && draftNet(employee) === draft.net; });
    const review = people.filter((employee) => !ready.includes(employee));
    if (ready.length === 0) return setErrorMessage(`Su cuenta cambió desde que lo guardaste: ${review.map(({ name }) => name).join(", ")}. Pulsa Cambiar, revísalo y guárdalo otra vez.`);
    const silent = ready.filter(({ id }) => !record(id)?.phone);
    const unproved = ready.filter(({ id }) => { const draft = record(id)!.draft!; return draft.method !== "cash" && !draft.receipt; });
    const names = (list: PayrollEmployee[]) => list.map(({ name }) => name).join(", ");
    if (!await askConfirm({
      kind: "send", title: ready.length === 1 ? `¿Confirmar el pago de ${ready[0].name} y enviarlo?` : `¿Confirmar ${ready.length} pagos y enviarlos juntos?`, confirm: "Confirmar y enviar",
      amount: money(ready.reduce((sum, employee) => sum + draftNet(employee), 0)), rows: ready.length > 1 ? ready.map((employee) => ({ label: employee.name, value: money(draftNet(employee)) })) : undefined,
      notes: [
        ...(payroll.today < payroll.ends ? ["La quincena todavía no termina: los días que faltan contarán como trabajados."] : []),
        ...(unproved.length ? [`Sin foto del comprobante: ${names(unproved)}.`] : []),
        ...(silent.length ? [`Sin WhatsApp confirmado, no les llegará el desglose: ${names(silent)}.`] : []),
        ...(review.length ? [`Quedan fuera porque su cuenta cambió: ${names(review)}.`] : []),
      ],
    })) return;
    setNotice("");
    setErrorMessage("");
    setBusy(true);
    const failed: string[] = [];
    let paid = 0;
    let sent = 0;
    for (const [index, employee] of ready.entries()) {
      const draft = record(employee.id)!.draft!;
      const payment = draftPayment(draft);
      setSending(employee.id);
      setProgress(`Enviando ${index + 1} de ${ready.length}…`);
      const { error } = await supabase.rpc("admin_pay_staff", { p_account: employee.id, p_starts: starts, p_method: payment.method, p_cash: payment.cash, p_receipt: payment.receipt, p_debt: draft.debt, p_debt_id: newId() });
      if (error) { failed.push(`${employee.name}: ${explain(error)}`); continue; }
      paid += 1;
      if (!record(employee.id)?.phone) continue;
      const problem = await report(employee);
      if (problem) failed.push(`${employee.name}: el pago quedó confirmado, pero el desglose no salió. ${problem}`);
      else sent += 1;
    }
    setSending("");
    setProgress("");
    setBusy(false);
    await load();
    if (paid) setNotice(`✓ ${paid === 1 ? "1 pago confirmado" : `${paid} pagos confirmados`} y ${sent === 1 ? "1 desglose enviado" : `${sent} desgloses enviados`} por WhatsApp.`);
    if (failed.length) setErrorMessage(failed.join(" · "));
  }

  async function drop(employee: PayrollEmployee) {
    if (!await askConfirm({ kind: "undo", title: `¿Quitar el pago guardado de ${employee.name}?`, amount: money(draftNet(employee)), text: "Se borra lo que preparaste, y vuelve a quedar por pagar. A la persona no se le ha enviado nada.", confirm: "Quitar" })) return;
    await send("admin_drop_pay", { p_account: employee.id, p_starts: starts }, `Se quitó el pago guardado de ${employee.name}.`);
  }

  /** Le manda a cada uno su reporte de pago por WhatsApp, de uno en uno. */
  async function sendReports(people: PayrollEmployee[]) {
    if (sending || !payroll) return;
    const open = payroll.today < payroll.ends && people.some(({ paid_at }) => !paid_at);
    if (!await askConfirm({
      kind: "send", title: people.length === 1 ? `Enviar a ${people[0].name} su reporte de pago` : `Enviar su reporte de pago a ${people.length} empleados`, confirm: "Enviar por WhatsApp",
      rows: people.length > 1 ? people.map((employee) => ({ label: employee.name, value: money(net(employee)) })) : undefined, amount: people.length === 1 ? money(net(people[0])) : undefined,
      notes: open ? ["La quincena todavía no termina: el mensaje dice que el monto puede cambiar."] : undefined,
    })) return;
    await deliver(people);
  }

  /** Manda uno. Devuelve qué falló, o vacío si salió. */
  async function report(employee: PayrollEmployee) {
    try {
      const { data } = await supabase!.auth.getSession();
      const response = await fetch("/api/pay-report", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify({ account: employee.id, starts }) });
      return response.ok ? "" : (await response.json().catch(() => null) as { error?: string } | null)?.error ?? "No se pudo enviar.";
    } catch (cause) {
      console.error("No se pudo enviar el reporte de pago.", cause);
      return "No se pudo enviar. Revisa tu internet.";
    }
  }

  async function deliver(people: PayrollEmployee[], paid = false) {
    if (!supabase) return;
    setNotice("");
    setErrorMessage("");
    const failed: string[] = [];
    for (const [index, employee] of people.entries()) {
      setSending(employee.id);
      if (people.length > 1) setProgress(`Enviando ${index + 1} de ${people.length}…`);
      const problem = await report(employee);
      if (problem) failed.push(`${employee.name}: ${problem}`);
    }
    setSending("");
    setProgress("");
    const sent = people.length - failed.length;
    if (paid) setNotice(`✓ Pago de ${people[0].name} guardado${sent ? ", y le enviamos el desglose por WhatsApp" : ""}.`);
    else if (sent > 0) setNotice(people.length === 1 ? `✓ Reporte enviado a ${people[0].name}.` : `✓ Se enviaron ${sent} de ${people.length} reportes.`);
    if (failed.length) setErrorMessage(failed.join(" · "));
    await load();
  }

  async function openDay(next: AttendanceDay) {
    setDay(next);
    setPhotos(null);
    setSignature(null);
    setErrorMessage("");
    if (!supabase || !person) return;
    if (person.remote_days?.includes(next.day)) {
      const { data, error } = await supabase.rpc("remote_day_signature", { p_account: person.id, p_day: next.day });
      if (error) reportBackground("No se pudo cargar la firma de ese día.", error);
      else setSignature(data as string | null);
      return;
    }
    const { data, error } = await supabase.rpc("admin_attendance_photos", { p_account: person.id, p_day: next.day });
    if (error) reportBackground("No se pudieron cargar las fotos de ese día.", error);
    else setPhotos(data as Photos | null);
  }

  async function saveDay(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!person || !day) return;
    const form = new FormData(event.currentTarget);
    const saved = await send("admin_set_attendance", {
      p_account: person.id, p_day: day.day, p_came: form.get("came") || null, p_lunch_out: form.get("lunch_out") || null, p_lunch_in: form.get("lunch_in") || null, p_left: form.get("left") || null, p_excused: noMarks ? form.get("missed") !== "on" : form.get("excused") === "on", p_note: form.get("note"),
    }, "Día corregido.");
    if (saved) setDay(null);
  }

  const fromHome = Boolean(day && person?.remote_days?.includes(day.day));
  /** El delivery no marca: solo se le pone si faltó. */
  const noMarks = person?.role === "delivery" && !day?.came_at;
  const lastDay = payroll ? Number(payroll.ends.slice(8)) : "";
  const title = `${Number(starts.slice(8))} al ${lastDay || (starts.endsWith("01") ? 15 : "fin")} de ${new Intl.DateTimeFormat("es", { month: "long", year: "numeric", timeZone: "UTC" }).format(new Date(`${starts}T00:00:00Z`))}`;

  return (
    <>
      <div className="staff-heading"><h1>Pagos de nómina</h1></div>
      {notice && !person && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && !person && !paying && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <PayrollBoard payroll={payroll} title={title} isCurrent={starts >= current} debts={debts?.starts === starts ? debts.list : []} contacts={contacts?.starts === starts ? contacts.list : null} busy={busy} sending={sending} progress={progress}
        onConfirmed={load} onMove={move} onPay={(employee) => void pay(employee)} onSend={(people) => void sendReports(people)} onSettle={(people) => void settle(people)} onDrop={(employee) => void drop(employee)} onOpen={(id) => { setOpenId(id); setDay(null); setNotice(""); setErrorMessage(""); }} />
      {debts && payroll && debts.starts === starts && <StaffDebts debts={debts.list} employees={payroll.employees} starts={starts} title={title} onChange={load} />}
      <section className="staff-card">
        <h2>Cómo se calcula</h2>
        <p>Cuentan como faltantes las faltas, llegar más de {payroll?.settings.grace ?? 10} minutos tarde, pasarse del almuerzo y salir antes. A los remotos, lo que no completen de su día. Los delivery no marcan: cobran la quincena completa, menos los días en que pongas que faltaron. Las horas extra de la misma quincena las reponen; las que sobran se muestran, pero no se pagan solas. No incluye TSS ni otras deducciones.</p>
      </section>

      {paying && payroll && <PayDialog key={paying.id} draft={record(paying.id)?.draft} onSave={(order) => void savePay(paying, order, true)} person={paying} debt={debts?.starts === starts ? debts.list.find(({ id }) => id === paying.id) : undefined} early={payroll.today < payroll.ends} reaches={contacts?.starts === starts ? Boolean(record(paying.id)?.phone) : undefined} busy={busy} errorMessage={errorMessage} onPay={(order) => void savePay(paying, order)} onClose={() => { setPayingId(""); setErrorMessage(""); }} onConfirmed={load} />}
      {person && payroll && (
        <div className="staff-dialog">
          <div className="payroll-detail" role="dialog" aria-modal="true" aria-labelledby="payroll-person">
            <h2 id="payroll-person">{person.name}</h2>
            {notice && <p role="status">{notice}</p>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            {day ? (
              <form key={day.day} onSubmit={saveDay}>
                <h3>{longDay(day.day)}</h3>
                {fromHome && <p>Trabajó en remoto {hoursText(day.worked)}{day.missing > 0 && ` y le faltaron ${hoursText(day.missing)}`}. {signature ? "Firmó que vio el aviso:" : day.missing > 0 && "Todavía no ha firmado el aviso."}</p>}
                {fromHome && signature && <Image className="idle-signature" src={signature} alt={`Firma de ${person.name}`} width={800} height={360} unoptimized />}
                {!fromHome && (person.face_photo || Object.values(photos ?? {}).some(Boolean)) && (
                  <div className="payroll-photos">
                    {person.face_photo && <figure><Image src={person.face_photo} alt="" width={110} height={110} unoptimized /><figcaption>Registrada</figcaption></figure>}
                    {(Object.keys(dayMarks) as DayMark[]).map((mark) => photos?.[mark] && <figure key={mark}><Image src={photos[mark]} alt="" width={110} height={110} unoptimized /><figcaption>{dayMarks[mark]}</figcaption></figure>)}
                  </div>
                )}
                {!fromHome && !noMarks && <div className="payroll-times">
                  {(Object.keys(dayMarks) as DayMark[]).map((mark) => <label className="staff-field" key={mark}>{dayMarks[mark]}<input type="time" name={mark} defaultValue={clockField(day[`${mark}_at`])} /></label>)}
                </div>}
                {noMarks
                  ? <label className="payroll-check"><input type="checkbox" name="missed" defaultChecked={day.state === "absent"} /> Faltó: se le descuenta el día</label>
                  : <label className="payroll-check"><input type="checkbox" name="excused" defaultChecked={day.state === "excused"} /> Justificado: se le paga el día completo</label>}
                <label className="staff-field">Nota (opcional)<input name="note" maxLength={200} defaultValue={day.state === "closed" ? "" : day.note ?? ""} /></label>
                <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button><button className="staff-button is-light" type="button" onClick={() => { setDay(null); setErrorMessage(""); }}>Volver</button></div>
              </form>
            ) : (
              <>
                {person.salary !== null && <p>Quincena {money(person.salary)} · Mes {money(person.monthly!)} · Día {money(person.day_rate!)} · Hora {money(person.hour_rate!)}</p>}
                {person.salary !== null && (
                  <section className="att-board pay-detail">
                    <div className="pay-net" data-tone={person.paid_at ? "green" : "violet"}><span>{person.paid_at ? "Se le pagó" : "A pagar"}</span><strong>{money(net(person))}</strong><small>Se le descuentan {money((person.discount ?? 0) + abono(person))} de {money(person.salary)}</small></div>
                    <PayCuts person={person} settings={payroll.settings} debt={debts?.starts === starts ? debts.list.find(({ id }) => id === person.id) : undefined} idles={record(person.id)?.idles} days />
                    {person.paid_at && <PaidWith payment={record(person.id)} net={net(person)} />}
                    {person.paid_at && record(person.id)?.receipt && <ProofPhoto bucket={payReceiptBucket} path={record(person.id)!.receipt!} alt="Comprobante de la transferencia" />}
                    <details><summary>Ver el mensaje que recibe por WhatsApp</summary><p className="pay-message">{payReport(person, payroll, starts, debts?.starts === starts ? debts.list.find(({ id }) => id === person.id) : undefined, record(person.id), record(person.id)?.idles).replaceAll("*", "")}</p></details>
                    {person.id !== staff.id && record(person.id)?.phone && <button type="button" className="pay-whatsapp" disabled={busy || Boolean(sending)} onClick={() => void sendReports([person])}>{sending === person.id ? "Enviando…" : "Enviar por WhatsApp"}</button>}
                  </section>
                )}
                {person.paid_at && <p>Pagado el {shortDate(person.paid_at)}.</p>}
                {(person.missing > 0 || person.extra > 0) && <p>Le faltaron {hoursText(person.missing)} · Hizo {hoursText(person.extra)} extra.{Boolean(person.idle) && ` Sin actividad en el sistema: ${hoursText(person.idle!)}.`}{person.covered > 0 && person.owed === 0 && <strong> Las horas que debía ya están cumplidas ✓</strong>}{person.covered > 0 && person.owed > 0 && ` Repuso ${hoursText(person.covered)}; debe ${hoursText(person.owed)}.`}{person.extra_left > 0 && ` Le sobran ${hoursText(person.extra_left)} extra.`}</p>}
                <ul className="staff-list">
                  {person.days.filter((item) => item.state !== "not_hired" && item.day <= payroll.today).map((item) => (
                    <li key={item.day}>
                      <span><strong>{longDay(item.day)}</strong><small>{person.remote_days?.includes(item.day) ? "Remoto · " : item.came_at ? `${marksText(item)} · ` : ""}{person.role === "delivery" && item.state === "untracked" ? "Día pagado" : dayStates[item.state]}{item.worked > 0 && ` · ${hoursText(item.worked)}`}{item.edited && " · Corregido"}{item.note && ` · ${item.note}`}</small>{item.missing > 0 && <small className="order-due">Le faltaron {hoursText(item.missing)}{faultsText(item) && `: ${faultsText(item).toLocaleLowerCase("es")}`}</small>}{item.extra > 0 && item.state !== "extra" && <small className="is-extra">Hizo {hoursText(item.extra)} extra</small>}</span>
                      {!person.paid_at && person.id !== staff.id && item.day <= payroll.today && <span className="staff-row-buttons"><button type="button" onClick={() => void openDay(item)}>Corregir</button></span>}
                    </li>
                  ))}
                </ul>
                <button className="staff-button is-light" type="button" onClick={() => { setOpenId(""); setNotice(""); setErrorMessage(""); }}>Cerrar</button>
              </>
            )}
          </div>
        </div>
      )}
    </>
  );
}
