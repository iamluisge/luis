"use client";

import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { money } from "@/lib/orders";
import { dayName, periods, rangeOf, today, type Period } from "@/lib/periods";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Rate = { percent: number; with_winky: boolean; starts: string; by?: string | null };
type Report = {
  base: number; commission: number; returned: number; web: number; winky: number; invoices: number;
  /** Los porcentajes que se usaron en estas fechas. */
  percents: number[];
  days: { day: string; base: number; commission: number }[];
  pending: { orders: number; amount: number };
  rate: Rate | null;
  rates: Rate[];
};
const percentText = (percent: number) => `${Number(percent).toLocaleString("es-DO", { maximumFractionDigits: 2 })}%`;
/** La primera fecha guardada solo quiere decir «desde siempre». */
const startText = (day: string) => day <= "2020-01-01" ? "Desde el principio" : `Desde el ${dayName(day, { dateStyle: "long" })}`;

export default function AdminCommission() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [period, setPeriod] = useState<Period>("month");
  const [range, setRange] = useState(() => rangeOf("month"));
  const [loaded, setLoaded] = useState<{ key: string; report: Report } | null>(null);
  const [failure, setFailure] = useState("");
  const [form, setForm] = useState<{ percent: string; winky: boolean; starts: string } | null>(null);
  const [formError, setFormError] = useState("");
  const [notice, setNotice] = useState("");
  const [busy, setBusy] = useState(false);
  const lastRequest = useRef(0);
  const { from, to } = range;
  const valid = from !== "" && to !== "" && from <= to;
  const key = `${from}|${to}`;

  const load = useCallback(async () => {
    if (!isAdmin || !valid) return;
    const request = ++lastRequest.current;
    setFailure("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("commission_report", { p_from: from, p_to: to });
    if (request !== lastRequest.current) return;
    if (error) {
      console.error("No se pudo calcular la comisión.", error);
      return setFailure(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el código de la comisión por ventas." : "No se pudo calcular la comisión. Recarga la página.");
    }
    setLoaded({ key: `${from}|${to}`, report: data as Report });
  }, [from, isAdmin, to, valid]);
  useEffect(() => void load(), [load]);
  useLive(["orders", "staff"], load, { on: isAdmin, gap: 15 });

  if (!isAdmin) return <p>Solo la administración puede ver la comisión.</p>;

  const report = loaded?.key === key ? loaded.report : null;
  const rate = loaded?.report.rate ?? null;

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!form) return;
    setBusy(true);
    setFormError("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_set_commission", { p_percent: Number(form.percent), p_with_winky: form.winky, p_starts: form.starts });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la comisión.", error);
      return setFormError(error.message.includes("OWNER_REQUIRED") ? "Solo el administrador principal puede cambiar el porcentaje." : error.message.includes("INVALID_COMMISSION") ? "Revisa el porcentaje, de 0 a 100, y la fecha." : "No se pudo guardar. Inténtalo otra vez.");
    }
    setNotice(`Listo: ${percentText(Number(form.percent))} de comisión.`);
    setForm(null);
    await load();
  }

  return (
    <>
      <div className="staff-heading"><h1>Comisión por ventas</h1>{staff.isOwner && rate && !form && <button className="staff-button" type="button" onClick={() => { setNotice(""); setFormError(""); setForm({ percent: String(Number(rate.percent)), winky: rate.with_winky, starts: today() }); }}>Cambiar el porcentaje</button>}</div>
      {notice && <p className="expense-done" role="status">✓ {notice}</p>}

      {form && loaded && (
        <form className="staff-card commission-form" onSubmit={save}>
          <h2>Porcentaje de comisión</h2>
          <div className="staff-form">
            <label>Porcentaje de cada venta (%)<input autoFocus required type="number" inputMode="decimal" min={0} max={100} step="0.01" value={form.percent} onChange={(event) => setForm({ ...form, percent: event.target.value })} /></label>
            <label>Vale desde<input required type="date" min="2020-01-01" value={form.starts} onChange={(event) => setForm({ ...form, starts: event.target.value })} /></label>
          </div>
          <label className="expense-repeat"><input type="checkbox" checked={form.winky} onChange={(event) => setForm({ ...form, winky: event.target.checked })} /> <span>Sumar también lo que aparta Winky por WhatsApp<small>Sin marcar, solo cuentan las ventas que hace el personal.</small></span></label>
          <p>Lo vendido antes de esa fecha conserva su porcentaje. Por cada RD$10,000 vendidos, la comisión será de <strong>{money(100 * (Number(form.percent) || 0))}</strong>.</p>
          {formError && <p className="staff-error" role="alert">{formError}</p>}
          <div className="staff-form-buttons">
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
            <button className="staff-button is-light" type="button" onClick={() => setForm(null)}>Cancelar</button>
          </div>
          {loaded.report.rates.length > 1 && <ul className="commission-rates">{loaded.report.rates.map((item) => <li key={item.starts}><strong>{percentText(item.percent)}</strong> {startText(item.starts)}{item.with_winky && " · con Winky"}</li>)}</ul>}
        </form>
      )}

      <section className="staff-card report-filters">
        <div className="order-tabs" role="group" aria-label="Periodo">
          {(Object.keys(periods) as Period[]).map((name) => <button key={name} type="button" aria-pressed={period === name} onClick={() => { setPeriod(name); if (name !== "custom") setRange(rangeOf(name)); }}>{periods[name]}</button>)}
        </div>
        {period === "custom" && <div className="order-filters"><label>Desde<input type="date" max={to || today()} value={from} onChange={(event) => setRange({ from: event.target.value, to })} /></label><label>Hasta<input type="date" min={from || undefined} max={today()} value={to} onChange={(event) => setRange({ from, to: event.target.value })} /></label></div>}
        {valid ? <p>{from === to ? dayName(from, { dateStyle: "full" }) : `Del ${dayName(from, { dateStyle: "long" })} al ${dayName(to, { dateStyle: "long" })}`}</p> : <p className="order-due">Elige las dos fechas: la primera no puede ser después de la segunda.</p>}
      </section>
      {failure && <p className="staff-card staff-error" role="alert">{failure}</p>}
      {!report && valid && !failure && <p>Cargando…</p>}

      {report && (
        <>
          <div className="finance-cards commission-cards">
            <div className="finance-net"><span>Comisión generada</span><strong>{money(report.commission)}</strong><small>{report.percents.length > 1 ? "Con el porcentaje que valía cada día" : `El ${percentText(report.percents[0] ?? rate?.percent ?? 0)} de las ventas internas`}</small></div>
            <div className="staff-card"><span>Ventas internas</span><strong>{money(report.base)}</strong><small>{report.invoices.toLocaleString("es-DO")} {report.invoices === 1 ? "factura entregada" : "facturas entregadas"}, sin el envío</small></div>
            <div className="staff-card"><span>Página web</span><strong>{money(report.web)}</strong><small>No suma a la comisión</small></div>
            <div className="staff-card"><span>Winky por WhatsApp</span><strong>{money(report.winky)}</strong><small>{rate?.with_winky ? "Suma a la comisión" : "No suma a la comisión"}</small></div>
          </div>
          <section className="staff-card">
            <header><h2>Comisión por día</h2></header>
            {report.days.length === 0 ? <p>No hay ventas internas entregadas en estas fechas.</p> : (
              <div className="settlement-table report-table">
                <table>
                  <thead><tr><th>Día</th><th>Ventas internas</th><th>Comisión</th></tr></thead>
                  <tbody>{report.days.map((day) => <tr key={day.day}><td data-label="Día"><strong>{dayName(day.day, { weekday: "long", day: "numeric", month: "long" })}</strong></td><td data-label="Ventas internas">{money(day.base)}</td><td data-label="Comisión"><strong className={day.commission < 0 ? "order-due" : undefined}>{money(day.commission)}</strong></td></tr>)}</tbody>
                  <tfoot><tr><td data-label="">Total</td><td data-label="Ventas internas">{money(report.base)}</td><td data-label="Comisión">{money(report.commission)}</td></tr></tfoot>
                </table>
              </div>
            )}
          </section>
          <section className="staff-card report-notes">
            <h2>Cómo se calcula</h2>
            <p>Suma las ventas hechas en el sistema por cualquier empleado, al entregarse, con los descuentos ya restados y sin el envío.</p>
            <p>Lo que el cliente empezó en la página web no suma, aunque después lo siga una vendedora.</p>
            {report.returned > 0 && <p>Ya restado por devoluciones: <strong>{money(report.returned)}</strong>.</p>}
            {report.pending.orders > 0 && <p>Todavía por entregar: <strong>{report.pending.orders} {report.pending.orders === 1 ? "pedido interno" : "pedidos internos"} por {money(report.pending.amount)}</strong>. Sumarán al entregarse.</p>}
          </section>
        </>
      )}
    </>
  );
}
