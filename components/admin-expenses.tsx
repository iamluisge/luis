"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { longDay } from "@/lib/calendar";
import { money } from "@/lib/orders";
import { dayName, monthBefore, periods, rangeOf, today, type Period } from "@/lib/periods";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const methods = { cash: "Efectivo", transfer: "Transferencia", card: "Tarjeta" } as const;
type Method = keyof typeof methods;
type Entry = { id: string; day: string; category: string; note: string | null; amount: number; method: Method; recurring: boolean; by: string | null };
type Recurring = { id: string; category: string; note: string | null; amount: number; method: Method; month_day: number };
type Totals = { products: number; cost: number; unknown: number; without_cost: number; shipping: number; gross: number; expenses: number; payroll_paid: number; payroll_unpaid: number; net: number };
type Finances = Totals & { categories: { category: string; amount: number; count: number }[]; entries: Entry[]; recurring: Recurring[]; used: string[] };

const icons: Record<string, string> = {
  "Combustible": "⛽", "Comida": "🍽️", "Alquiler": "🏠", "Electricidad": "💡", "Agua": "💧", "Internet y teléfono": "📶", "Publicidad": "📣",
  "Fundas y empaques": "🛍️", "Transporte": "🚚", "Reparaciones": "🔧", "Limpieza": "🧽", "Impuestos": "🧾", "Comisiones del banco": "🏦", "Ayudas y bonos": "🎁",
};
const iconOf = (category: string) => icons[category] ?? "💸";
const errors: Record<string, string> = {
  INVALID_EXPENSE: "Revisa el gasto: lleva una categoría y un monto mayor que cero.",
  INVALID_DAY: "La fecha del gasto no puede ser futura.",
  EXPENSE_NOT_FOUND: "Ese gasto ya se quitó. Recarga la página.",
};
type Form = { id: string | null; amount: string; category: string; custom: boolean; note: string; day: string; method: Method; repeats: boolean };
const emptyForm = (): Form => ({ id: null, amount: "", category: "", custom: false, note: "", day: today(), method: "cash", repeats: false });
const share = (part: number, whole: number) => whole > 0 ? `${(part / whole * 100).toLocaleString("es-DO", { maximumFractionDigits: 1 })}%` : "—";
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Cuánto subió o bajó. Si subir es malo, como en los gastos, "isCost". */
function Change({ now, before, isCost = false }: { now: number; before: number | undefined; isCost?: boolean }) {
  if (before === undefined) return null;
  const difference = now - before;
  if (Math.abs(difference) < 0.01) return <small>Igual que el mes anterior</small>;
  return <small className={difference > 0 === isCost ? "is-worse" : "is-better"}>{difference > 0 ? "▲" : "▼"} {money(Math.abs(difference))} {difference > 0 ? "más" : "menos"} que el mes anterior</small>;
}

function downloadSheet(finances: Finances, from: string, to: string) {
  const number = (value: number) => value.toFixed(2);
  // El apóstrofo evita que Excel tome como fórmula un texto que empieza con =, +, - o @.
  const cell = (text: string) => `"${(/^[=+\-@]/.test(text) ? `'${text}` : text).replace(/"/g, '""')}"`;
  const rows = [
    ["Resumen", `Del ${from} al ${to}`], ["Ventas de productos", number(finances.products)], ["Costo de la mercancía", number(-finances.cost)], ["Ventas sin costo registrado", number(-finances.unknown)],
    ["Envíos cobrados", number(finances.shipping)], ["Ganancia bruta", number(finances.gross)], ["Gastos", number(-finances.expenses)], ["Nómina", number(-finances.payroll_paid - finances.payroll_unpaid)], ["Ganancia neta", number(finances.net)],
    [], ["Fecha", "Categoría", "Detalle", "Pagado con", "Monto", "Anotado por"],
    ...finances.entries.map((entry) => [entry.day, entry.category, entry.note ?? "", methods[entry.method], number(entry.amount), entry.by ?? ""]),
  ];
  const text = rows.map((row) => row.map((value) => /^-?\d+\.\d\d$/.test(value) ? value : cell(value)).join(",")).join("\r\n");
  const url = URL.createObjectURL(new Blob([`\ufeff${text}`], { type: "text/csv;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = `winkel-gastos-${from}-a-${to}.csv`;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function AdminExpenses() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [period, setPeriod] = useState<Period>("month");
  const [range, setRange] = useState(() => rangeOf("month"));
  const [loaded, setLoaded] = useState<{ key: string; finances: Finances; before?: Totals } | null>(null);
  const [failure, setFailure] = useState("");
  const [form, setForm] = useState(emptyForm);
  const [notice, setNotice] = useState("");
  const [formError, setFormError] = useState("");
  const [busy, setBusy] = useState(false);
  const [search, setSearch] = useState("");
  const formRef = useRef<HTMLFormElement>(null);
  const lastRequest = useRef(0);
  const { from, to } = range;
  const valid = from !== "" && to !== "" && from <= to;
  const compares = period === "month" || period === "last";
  const key = `${from}|${to}|${compares}`;

  const load = useCallback(async () => {
    if (!isAdmin || !valid) return;
    const request = ++lastRequest.current;
    setFailure("");
    const supabase = getSupabaseBrowserClient()!;
    const past = monthBefore({ from, to });
    const [current, previous] = await Promise.all([
      supabase.rpc("finance_report", { p_from: from, p_to: to }),
      compares ? supabase.rpc("finance_report", { p_from: past.from, p_to: past.to }) : null,
    ]);
    if (request !== lastRequest.current) return;
    if (current.error) {
      reportBackground("No se pudieron cargar los gastos.", current.error);
      setFailure(current.error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el código de gastos y ganancias." : "No se pudieron cargar los gastos. Recarga la página.");
      return;
    }
    if (previous?.error) console.error("No se pudo comparar con el mes anterior.", previous.error);
    setLoaded({ key: `${from}|${to}|${compares}`, finances: current.data as Finances, before: previous?.data as Totals | undefined ?? undefined });
  }, [compares, from, isAdmin, to, valid]);

  useEffect(() => void load(), [load]);
  useLive(["orders", "settings", "staff", "products"], load, { on: isAdmin, gap: 15 });

  if (!isAdmin) return <p>Solo la administración puede ver los gastos.</p>;

  const finances = loaded?.key === key ? loaded.finances : null;
  const before = loaded?.key === key ? loaded.before : undefined;
  const categories = [...new Set([...Object.keys(icons), ...(loaded?.finances.used ?? [])])];
  const payroll = finances ? finances.payroll_paid + finances.payroll_unpaid : 0;
  const entries = finances?.entries.filter((entry) => plain(`${entry.category} ${entry.note ?? ""} ${methods[entry.method]}`).includes(plain(search.trim()))) ?? [];
  const days = [...new Set(entries.map((entry) => entry.day))];
  const sum = (list: Entry[]) => list.reduce((total, entry) => total + entry.amount, 0);

  async function send(name: string, values: Record<string, unknown>, done: string) {
    setBusy(true);
    setNotice("");
    setFormError("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    setBusy(false);
    if (error) {
      const known = Object.keys(errors).find((code) => error.message.includes(code));
      if (!known) console.error("No se pudo guardar el gasto.", error);
      setFormError(known ? errors[known] : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
    setNotice(done);
    await load();
    return true;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const amount = Number(form.amount);
    const category = form.category.trim();
    if (!category) return setFormError("Elige en qué se gastó.");
    const done = `${money(amount)} en ${category}`;
    const values = { p_category: category, p_note: form.note, p_amount: amount, p_method: form.method };
    const saved = form.repeats && !form.id
      ? await send("admin_add_recurring_expense", { ...values, p_month_day: Number(form.day.slice(8)), p_this_month: true }, `Listo: ${done}, todos los meses.`)
      : await send("admin_save_expense", { ...values, p_expense: form.id, p_day: form.day }, form.id ? "Gasto corregido." : `Anotado: ${done}.`);
    if (saved) setForm({ ...emptyForm(), day: form.id ? today() : form.day, method: form.method });
  }

  function edit(entry: Entry) {
    setNotice("");
    setFormError("");
    setForm({ id: entry.id, amount: String(entry.amount), category: entry.category, custom: false, note: entry.note ?? "", day: entry.day, method: entry.method, repeats: false });
    formRef.current?.scrollIntoView({ behavior: "smooth", block: "center" });
  }

  async function remove(entry: Entry) {
    if (!await askConfirm({ kind: "undo", title: `¿Quitar este gasto de ${entry.category}?`, amount: money(entry.amount), confirm: "Quitar" })) return;
    if (await send("admin_remove_expense", { p_expense: entry.id }, "Gasto quitado.") && form.id === entry.id) setForm(emptyForm());
  }

  async function endRecurring(item: Recurring) {
    if (await askConfirm({ kind: "undo", title: `¿Que ${item.category} deje de anotarse cada mes?`, text: "Lo ya anotado se queda.", confirm: "Dejar de anotar" })) await send("admin_end_recurring_expense", { p_recurring: item.id }, `${item.category} ya no se repite.`);
  }

  return (
    <>
      <div className="staff-heading"><h1>Gastos y ganancias</h1>{finances && <button className="staff-button is-light" type="button" onClick={() => downloadSheet(finances, from, to)}>Descargar para Excel</button>}</div>

      <form className="staff-card expense-form" ref={formRef} onSubmit={save}>
        <h2>{form.id ? "Corregir gasto" : "Anotar un gasto"}</h2>
        <label className="expense-amount"><span>RD$</span><input required type="number" inputMode="decimal" min={0.01} max={10000000} step="0.01" placeholder="0" aria-label="Cuánto se gastó" value={form.amount} onChange={(event) => setForm({ ...form, amount: event.target.value })} /></label>
        <div className="expense-chips" role="group" aria-label="En qué se gastó">
          {categories.map((category) => <button key={category} type="button" aria-pressed={!form.custom && form.category === category} onClick={() => setForm({ ...form, category, custom: false })}><span aria-hidden="true">{iconOf(category)}</span> {category}</button>)}
          <button type="button" aria-pressed={form.custom} onClick={() => setForm({ ...form, category: "", custom: true })}>➕ Otra</button>
        </div>
        <div className="staff-form">
          {form.custom && <label>Nombre de la categoría<input autoFocus required minLength={2} maxLength={40} value={form.category} onChange={(event) => setForm({ ...form, category: event.target.value })} /></label>}
          <label>Detalle (opcional)<input maxLength={200} placeholder="Por ejemplo: ruta de Santiago" value={form.note} onChange={(event) => setForm({ ...form, note: event.target.value })} /></label>
          <label>Fecha<input required type="date" max={today()} value={form.day} onChange={(event) => setForm({ ...form, day: event.target.value })} /></label>
          <label>Pagado con<select value={form.method} onChange={(event) => setForm({ ...form, method: event.target.value as Method })}>{Object.entries(methods).map(([method, name]) => <option key={method} value={method}>{name}</option>)}</select></label>
        </div>
        {!form.id && <label className="expense-repeat"><input type="checkbox" checked={form.repeats} onChange={(event) => setForm({ ...form, repeats: event.target.checked })} /> <span>Se repite todos los meses<small>{form.repeats && form.day ? `Se anotará solo cada día ${Number(form.day.slice(8))}${Number(form.day.slice(8)) > 28 ? " o el último del mes" : ""}, desde este mes.` : "Para alquiler, internet y otros pagos fijos."}</small></span></label>}
        {formError && <p className="staff-error" role="alert">{formError}</p>}
        {notice && <p className="expense-done" role="status">✓ {notice}</p>}
        <div className="staff-form-buttons">
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : form.id ? "Guardar cambios" : "Anotar gasto"}</button>
          {form.id && <button className="staff-button is-light" type="button" onClick={() => { setForm(emptyForm()); setFormError(""); }}>Cancelar</button>}
        </div>
      </form>

      <section className="staff-card report-filters">
        <div className="order-tabs" role="group" aria-label="Periodo">
          {(Object.keys(periods) as Period[]).map((name) => <button key={name} type="button" aria-pressed={period === name} onClick={() => { setPeriod(name); if (name !== "custom") setRange(rangeOf(name)); }}>{periods[name]}</button>)}
        </div>
        {period === "custom" && <div className="order-filters"><label>Desde<input type="date" max={to || today()} value={from} onChange={(event) => setRange({ from: event.target.value, to })} /></label><label>Hasta<input type="date" min={from || undefined} max={today()} value={to} onChange={(event) => setRange({ from, to: event.target.value })} /></label></div>}
        {valid ? <p>{from === to ? dayName(from, { dateStyle: "full" }) : `Del ${dayName(from, { dateStyle: "long" })} al ${dayName(to, { dateStyle: "long" })}`}{period === "month" && ". Se compara con los mismos días del mes anterior."}</p> : <p className="order-due">Elige las dos fechas: la primera no puede ser después de la segunda.</p>}
      </section>
      {failure && <p className="staff-card staff-error" role="alert">{failure}</p>}
      {!finances && valid && !failure && <p>Cargando…</p>}

      {finances && (
        <>
          <div className="finance-cards">
            <div className={`finance-net${finances.net < 0 ? " is-loss" : ""}`}><span>{finances.net < 0 ? "Pérdida neta" : "Ganancia neta"}</span><strong>{money(finances.net)}</strong><small>{finances.net < 0 ? "Los gastos y la nómina pasaron la ganancia bruta" : `Te quedan ${share(finances.net, finances.products + finances.shipping)} de lo que entró`}</small><Change now={finances.net} before={before?.net} /></div>
            <div className="staff-card"><span>Ganancia bruta</span><strong>{money(finances.gross)}</strong><Change now={finances.gross} before={before?.gross} /></div>
            <div className="staff-card"><span>Gastos</span><strong>{money(finances.expenses)}</strong><Change isCost now={finances.expenses} before={before?.expenses} /></div>
            <div className="staff-card"><span>Nómina</span><strong>{money(payroll)}</strong><small>{finances.payroll_unpaid > 0 ? `${money(finances.payroll_unpaid)} sin marcar como pagada` : payroll > 0 ? "Toda pagada" : "Sin sueldos en estas fechas"}</small></div>
          </div>

          <div className="finance-columns">
            <section className="staff-card">
              <header><h2>Cómo sale la cuenta</h2></header>
              <dl className="finance-lines">
                <div><dt>Ventas de productos</dt><dd>{money(finances.products)}</dd></div>
                <div><dt>Lo que te costó esa mercancía</dt><dd>− {money(finances.cost)}</dd></div>
                {Math.abs(finances.unknown) >= 0.01 && <div><dt>Ventas sin costo registrado<small>{finances.without_cost} unidades: no se sabe cuánto dejaron</small></dt><dd>− {money(finances.unknown)}</dd></div>}
                <div><dt>Envíos cobrados</dt><dd>+ {money(finances.shipping)}</dd></div>
                <div className="is-total"><dt>Ganancia bruta</dt><dd>{money(finances.gross)}</dd></div>
                <div><dt>Gastos</dt><dd>− {money(finances.expenses)}</dd></div>
                <div><dt>Nómina</dt><dd>− {money(payroll)}</dd></div>
                <div className="is-total"><dt>Ganancia neta</dt><dd className={finances.net < 0 ? "order-due" : undefined}>{money(finances.net)}</dd></div>
              </dl>
            </section>
            <section className="staff-card">
              <header><h2>En qué se fue el dinero</h2></header>
              {finances.categories.length === 0 ? <p>No hay gastos anotados en estas fechas.</p> : (
                <ul className="finance-categories">
                  {finances.categories.map(({ category, amount, count }) => (
                    <li key={category}><span><strong><span aria-hidden="true">{iconOf(category)}</span> {category}</strong><small>{count === 1 ? "1 gasto" : `${count} gastos`} · {share(amount, finances.expenses)}</small></span><b>{money(amount)}</b><i style={{ width: `${amount / finances.categories[0].amount * 100}%` }} /></li>
                  ))}
                </ul>
              )}
            </section>
          </div>

          <section className="staff-card">
            <header><h2>Gastos anotados</h2><span>{money(sum(entries))}</span></header>
            {finances.entries.length > 0 && <label className="staff-field"><input type="search" aria-label="Buscar un gasto" placeholder="Buscar por categoría o detalle" value={search} onChange={(event) => setSearch(event.target.value)} /></label>}
            {entries.length === 0 && <p>{search ? "Ningún gasto coincide." : "Anota el primero arriba."}</p>}
            {days.map((day) => {
              const list = entries.filter((entry) => entry.day === day);
              return (
                <div className="expense-day" key={day}>
                  <h3>{longDay(day)}<span>{money(sum(list))}</span></h3>
                  <ul>
                    {list.map((entry) => (
                      <li key={entry.id}>
                        <span className="expense-icon" aria-hidden="true">{iconOf(entry.category)}</span>
                        <span className="expense-what"><strong>{entry.category}{entry.recurring && <small className="staff-pill is-route">Cada mes</small>}</strong><small>{[entry.note, methods[entry.method], entry.by].filter(Boolean).join(" · ")}</small></span>
                        <b>{money(entry.amount)}</b>
                        <span className="expense-actions"><button type="button" onClick={() => edit(entry)}>Editar</button><button type="button" disabled={busy} onClick={() => void remove(entry)}>Quitar</button></span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </section>

          {finances.recurring.length > 0 && (
            <section className="staff-card expense-day">
              <header><h2>Gastos fijos de cada mes</h2><span>{money(finances.recurring.reduce((total, item) => total + item.amount, 0))}</span></header>
              <ul>
                {finances.recurring.map((item) => (
                  <li key={item.id}>
                    <span className="expense-icon" aria-hidden="true">{iconOf(item.category)}</span>
                    <span className="expense-what"><strong>{item.category}</strong><small>{[`Día ${item.month_day}`, item.note, methods[item.method]].filter(Boolean).join(" · ")}</small></span>
                    <b>{money(item.amount)}</b>
                    <span className="expense-actions"><button type="button" disabled={busy} onClick={() => void endRecurring(item)}>Dejar de repetir</button></span>
                  </li>
                ))}
              </ul>
            </section>
          )}

          <section className="staff-card report-notes">
            <h2>Para que la cuenta salga bien</h2>
            <p><strong>No anotes aquí la mercancía que compras para vender.</strong> Su costo ya se resta solo cuando se vende.</p>
            <p><strong>Tampoco anotes los sueldos.</strong> Salen de Pagos de nómina: cada quincena se reparte entre sus días. Los delivery también: no anotes su sueldo aquí.</p>
            <p>Las ventas cuentan cuando el pedido se entrega, y las devoluciones se restan.</p>
          </section>
        </>
      )}
    </>
  );
}
