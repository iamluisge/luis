"use client";

import { useState, type FormEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import { longDay } from "@/lib/calendar";
import { money } from "@/lib/orders";
import type { PayrollEmployee } from "@/lib/attendance";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Kind = "goods" | "loan" | "payment";
type Method = "payroll" | "cash" | "transfer";
export type StaffDebt = {
  id: string; name: string; balance: number; from_payroll: number;
  /** Nadie se anota sus propios abonos. */
  can_pay: boolean;
  entries: { id: string; kind: Kind; amount: number; method: Method | null; starts: string | null; note: string | null; day: string; by: string | null }[];
};

const kinds: Record<Kind, { icon: string; name: string; hint: string }> = {
  goods: { icon: "🛍️", name: "Mercancía a crédito", hint: "Se llevó algo de la tienda" },
  loan: { icon: "💵", name: "Préstamo", hint: "Se le prestó dinero" },
  payment: { icon: "✅", name: "Abono", hint: "Pagó una parte o todo" },
};
const methods: Record<Method, string> = { payroll: "Descontar de esta quincena", cash: "Pagó en efectivo", transfer: "Pagó por transferencia" };
const errors: Record<string, string> = {
  OWN_ACCOUNT: "No puedes anotar tus propias deudas ni abonos.",
  INVALID_DEBT: "Revisa el monto: tiene que ser mayor que cero.",
  MORE_THAN_OWED: "El abono es mayor que lo que debe.",
  MORE_THAN_PAY: "El abono es mayor que lo que va a cobrar en esta quincena.",
  PERIOD_PAID: "Esa quincena ya está pagada. Deshaz el pago para cambiarla, o anota el abono en efectivo.",
  ALREADY_PAID_DOWN: "Ya hay abonos a esa deuda. Quita primero el abono.",
};
type Form = { id: string; account: string; kind: Kind; amount: string; method: Method; note: string };

/** Lo que deben los empleados. */
export default function StaffDebts({ debts, employees, starts, title, onChange }: { debts: StaffDebt[]; employees: PayrollEmployee[]; starts: string; title: string; onChange: () => Promise<void> }) {
  const staff = useStaff();
  const [form, setForm] = useState<Form | null>(null);
  const [openId, setOpenId] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);

  const owing = debts.filter((debt) => debt.balance > 0);
  const total = owing.reduce((sum, debt) => sum + debt.balance, 0);
  const opened = debts.find((debt) => debt.id === openId);
  const chosen = form ? debts.find((debt) => debt.id === form.account) : undefined;
  const owed = chosen?.balance ?? 0;
  const employee = form ? employees.find(({ id }) => id === form.account) : undefined;
  /** Lo que todavía se le puede descontar de la quincena. */
  const available = employee && employee.pay !== null && !employee.paid_at ? Math.max(0, employee.pay - (chosen?.from_payroll ?? 0)) : 0;
  const amount = Number(form?.amount) || 0;
  const after = form?.kind === "payment" ? owed - amount : owed + amount;
  const people = employees.filter(({ id }) => id !== staff.id);

  function start(kind: Kind, account = "", typed?: Form) {
    const person = employees.find(({ id }) => id === account);
    const canDiscount = Boolean(person && person.pay && !person.paid_at);
    setNotice("");
    setErrorMessage("");
    setForm({ id: crypto.randomUUID(), account, kind, amount: typed?.amount ?? "", method: canDiscount ? "payroll" : "cash", note: typed?.note ?? "" });
  }

  async function run(name: string, values: Record<string, unknown>, done: string) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    if (error) {
      setBusy(false);
      const known = Object.keys(errors).find((code) => error.message.includes(code));
      if (!known) console.error("No se pudo guardar la deuda.", error);
      setErrorMessage(known ? errors[known] : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
    await onChange();
    setBusy(false);
    setNotice(done);
    return true;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    const name = employee?.name ?? chosen?.name ?? "";
    const saved = await run("admin_add_staff_debt", { p_id: form.id, p_account: form.account, p_kind: form.kind, p_amount: amount, p_method: form.kind === "payment" ? form.method : null, p_starts: form.kind === "payment" && form.method === "payroll" ? starts : null, p_note: form.note },
      form.kind === "payment" ? `${name} abonó ${money(amount)}. ${after > 0 ? `Le quedan ${money(after)}.` : "¡Ya no debe nada!"}` : `Anotado: ${name} debe ${money(after)}.`);
    if (saved) setForm(null);
  }

  async function remove(entry: StaffDebt["entries"][number]) {
    if (await askConfirm({ kind: "undo", title: `¿Quitar ${kinds[entry.kind].name.toLocaleLowerCase("es")}?`, amount: money(entry.amount), text: "Úsalo solo si se anotó por error.", confirm: "Quitar" })) await run("admin_remove_staff_debt", { p_id: entry.id }, "Quitado.");
  }

  return (
    <section className="staff-card staff-debts">
      <header>
        <div><h2>Deudas de empleados</h2><p>{owing.length === 0 ? "Nadie debe nada ahora mismo." : <>{owing.length === 1 ? "1 empleado debe" : `${owing.length} empleados deben`} <strong className="order-due">{money(total)}</strong></>}</p></div>
        <div className="staff-form-buttons">
          <button className="staff-button" type="button" onClick={() => start("goods")}>＋ Anotar deuda</button>
          {owing.length > 0 && <button className="staff-button debt-pay" type="button" onClick={() => start("payment", owing.length === 1 && owing[0].can_pay ? owing[0].id : "")}>💰 Registrar abono</button>}
        </div>
      </header>
      {notice && <p className="expense-done" role="status">✓ {notice}</p>}
      {errorMessage && !form && !opened && <p className="staff-error" role="alert">{errorMessage}</p>}
      {debts.length > 0 && (
        <ul className="debt-cards">
          {debts.map((debt) => {
            const all = debt.entries.reduce((sum, entry) => sum + (entry.kind === "payment" ? 0 : entry.amount), 0);
            return (
              <li key={debt.id} className={debt.balance > 0 ? undefined : "is-clear"}>
                <h3>{debt.name}</h3>
                {debt.balance > 0 ? <p><small>Debe</small><strong className="order-due">{money(debt.balance)}</strong></p> : <p><strong>Saldado ✓</strong></p>}
                <progress max={all} value={all - debt.balance} aria-label={`Abonado ${money(all - debt.balance)} de ${money(all)}`} />
                <small>Ha abonado {money(all - debt.balance)} de {money(all)}</small>
                <div>{debt.balance > 0 && debt.can_pay && <button className="staff-button debt-pay" type="button" onClick={() => start("payment", debt.id)}>Abonar</button>}<button className="staff-button is-light" type="button" onClick={() => { setOpenId(debt.id); setNotice(""); setErrorMessage(""); }}>Ver movimientos</button></div>
              </li>
            );
          })}
        </ul>
      )}

      {form && (
        <div className="staff-dialog">
          <form className="debt-form" role="dialog" aria-modal="true" aria-labelledby="debt-title" onSubmit={save}>
            <h2 id="debt-title">{form.kind === "payment" ? "Registrar un abono" : "Anotar una deuda"}</h2>
            {form.kind !== "payment" && <div className="debt-choices" role="group" aria-label="Qué se le anota">
              {(["goods", "loan"] as const).map((kind) => <button key={kind} type="button" aria-pressed={form.kind === kind} onClick={() => setForm({ ...form, kind })}><span aria-hidden="true">{kinds[kind].icon}</span><strong>{kinds[kind].name}</strong><small>{kinds[kind].hint}</small></button>)}
            </div>}
            <label className="staff-field">Empleado
              <select required value={form.account} onChange={(event) => start(form.kind, event.target.value, form)}>
                <option value="">Elige quién</option>
                {form.kind === "payment" ? owing.filter((debt) => debt.can_pay).map((debt) => <option key={debt.id} value={debt.id}>{debt.name} · debe {money(debt.balance)}</option>) : people.map(({ id, name }) => <option key={id} value={id}>{name}</option>)}
              </select>
            </label>
            <label className="staff-field">{form.kind === "payment" ? "¿Cuánto abona? (RD$)" : "¿Cuánto debe? (RD$)"}<input required type="number" inputMode="decimal" min={0.01} max={form.kind === "payment" ? owed || undefined : 10000000} step="0.01" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
            {form.kind === "payment" && form.account && (
              <div className="debt-choices is-methods" role="group" aria-label="Cómo lo paga">
                {(Object.keys(methods) as Method[]).map((method) => <button key={method} type="button" aria-pressed={form.method === method} disabled={method === "payroll" && available <= 0} onClick={() => setForm({ ...form, method })}><strong>{methods[method]}</strong>{method === "payroll" && <small>{employee?.paid_at ? "Ya está pagada" : available > 0 ? `Del ${title}. Cobra ${money(available)}` : "No tiene pago en esta quincena"}</small>}</button>)}
              </div>
            )}
            <label className="staff-field">Detalle (opcional)<input maxLength={200} placeholder={form.kind === "goods" ? "Por ejemplo: 2 termos" : ""} value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
            {form.kind === "goods" && <p>Esto no baja la existencia: la mercancía se descuenta en Ajustes de inventario.</p>}
            {form.account && <div className="debt-result"><span>Debe ahora <b>{money(owed)}</b></span><span>{form.kind === "payment" ? "Abona" : "Se le suma"} <b>{money(amount)}</b></span><span>Quedará debiendo <b className={after > 0 ? "order-due" : undefined}>{money(Math.max(0, after))}</b></span></div>}
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : form.kind === "payment" ? "Guardar abono" : "Guardar deuda"}</button><button className="staff-button is-light" type="button" onClick={() => { setForm(null); setErrorMessage(""); }}>Cancelar</button></div>
          </form>
        </div>
      )}

      {opened && !form && (
        <div className="staff-dialog">
          <div className="payroll-detail" role="dialog" aria-modal="true" aria-labelledby="debt-person">
            <h2 id="debt-person">{opened.name}</h2>
            <p>{opened.balance > 0 ? <>Debe <strong className="order-due">{money(opened.balance)}</strong></> : "No debe nada."}</p>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <ul className="staff-list debt-moves">
              {opened.entries.map((entry) => (
                <li key={entry.id}>
                  <span><strong>{kinds[entry.kind].icon} {kinds[entry.kind].name}</strong><small>{longDay(entry.day)}{entry.method && ` · ${entry.method === "payroll" ? "Descontado de la quincena" : entry.method === "cash" ? "En efectivo" : "Por transferencia"}`}{entry.method === "payroll" && entry.starts && ` del ${longDay(entry.starts)}`}{entry.note && ` · ${entry.note}`}{entry.by && ` · Lo anotó ${entry.by}`}</small></span>
                  <b className={entry.kind === "payment" ? "is-payment" : "order-due"}>{entry.kind === "payment" ? "−" : "+"} {money(entry.amount)}</b>
                  {opened.can_pay && <span className="staff-row-buttons"><button type="button" disabled={busy} onClick={() => void remove(entry)}>Quitar</button></span>}
                </li>
              ))}
            </ul>
            <div className="staff-form-buttons">{opened.can_pay && opened.balance > 0 && <button className="staff-button debt-pay" type="button" onClick={() => start("payment", opened.id)}>Abonar</button>}<button className="staff-button is-light" type="button" onClick={() => { setOpenId(""); setErrorMessage(""); }}>Cerrar</button></div>
          </div>
        </div>
      )}
    </section>
  );
}
