"use client";

import { useEffect, useMemo, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { money } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Figures = { amount: number; cost: number; profit: number };
type ProductRow = Figures & { id: string; name: string; category: string | null; units: number; returned: number; without_cost: number };
type Report = Figures & {
  invoices: number;
  shipping: number;
  /** Lo que rebajaron, ya restado de lo vendido. Faltan hasta instalar 20261226350000_points_and_coupons.sql. */
  coupons?: number;
  points?: number;
  units: number;
  returned: number;
  without_cost: number;
  pending: { orders: number; amount: number };
  days: (Figures & { day: string })[];
  products: ProductRow[];
};

type Period = "today" | "week" | "month" | "last" | "custom";
const periods: Record<Period, string> = { today: "Hoy", week: "Últimos 7 días", month: "Este mes", last: "Mes pasado", custom: "Elegir fechas" };
const today = () => new Intl.DateTimeFormat("en-CA", { timeZone: "America/Santo_Domingo" }).format(new Date());
const iso = (date: Date) => date.toISOString().slice(0, 10);
const addDays = (day: string, days: number) => iso(new Date(Date.parse(`${day}T00:00:00Z`) + days * 86_400_000));

function rangeOf(period: Exclude<Period, "custom">) {
  const now = today();
  const [year, month] = now.split("-").map(Number);
  if (period === "today") return { from: now, to: now };
  if (period === "week") return { from: addDays(now, -6), to: now };
  if (period === "month") return { from: `${now.slice(0, 8)}01`, to: now };
  return { from: iso(new Date(Date.UTC(year, month - 2, 1))), to: iso(new Date(Date.UTC(year, month - 1, 0))) };
}

const percent = (part: number, whole: number) => whole > 0 ? `${(part / whole * 100).toLocaleString("es-DO", { maximumFractionDigits: 1 })}%` : "—";
/** Lo vendido que tiene costo conocido: sin costo no se sabe cuánto se ganó. */
const margin = ({ cost, profit }: Figures) => percent(profit, cost + profit);
const dayName = (day: string, options: Intl.DateTimeFormatOptions = { day: "numeric", month: "short" }) => new Intl.DateTimeFormat("es-DO", { ...options, timeZone: "UTC" }).format(new Date(`${day}T00:00:00Z`));
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

const sorts = {
  profit: { label: "Más ganancia", compare: (first: ProductRow, second: ProductRow) => second.profit - first.profit },
  units: { label: "Más vendidos", compare: (first: ProductRow, second: ProductRow) => second.units - first.units },
  percent: { label: "Mayor % de ganancia", compare: (first: ProductRow, second: ProductRow) => second.profit / (second.cost || Infinity) - first.profit / (first.cost || Infinity) },
  low: { label: "Menor % de ganancia", compare: (first: ProductRow, second: ProductRow) => first.profit / (first.cost || Infinity) - second.profit / (second.cost || Infinity) },
  name: { label: "Nombre, A–Z", compare: (first: ProductRow, second: ProductRow) => first.name.localeCompare(second.name, "es", { numeric: true }) },
};

/** Una barra por día o, en periodos largos, por mes. */
function SalesChart({ days, from, to }: { days: Report["days"]; from: string; to: string }) {
  const [shown, setShown] = useState<string | null>(null);
  const length = Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000) + 1;
  const byMonth = length > 62;
  const bars = useMemo(() => {
    const keyOf = (day: string) => byMonth ? `${day.slice(0, 7)}-01` : day;
    const totals = new Map<string, Figures>();
    for (let day = from; day <= to; day = addDays(day, 1)) totals.set(keyOf(day), { amount: 0, cost: 0, profit: 0 });
    days.forEach((entry) => {
      const total = totals.get(keyOf(entry.day));
      if (total) { total.amount += entry.amount; total.cost += entry.cost; total.profit += entry.profit; }
    });
    return [...totals.entries()].map(([key, total]) => ({ key, ...total }));
  }, [byMonth, days, from, to]);
  if (bars.length < 2) return null;
  const top = Math.max(...bars.map((bar) => bar.amount), 1);
  const best = bars.reduce((first, second) => second.amount > first.amount ? second : first);
  const active = bars.find((bar) => bar.key === shown) ?? best;
  const label = (key: string) => byMonth ? dayName(key, { month: "long", year: "numeric" }) : dayName(key, { weekday: "long", day: "numeric", month: "long" });
  const every = Math.ceil(bars.length / 8);
  return (
    <section className="staff-card">
      <header><h2>Ventas por {byMonth ? "mes" : "día"}</h2></header>
      <p className="report-reading" aria-live="polite"><strong>{label(active.key)}{active === best && shown === null && " (el mejor)"}</strong><span>Vendido {money(active.amount)}</span><span>Ganancia {money(active.profit)}</span></p>
      <div className="report-chart" onMouseLeave={() => setShown(null)}>
        {bars.map((bar, index) => (
          <button type="button" key={bar.key} aria-label={`${label(bar.key)}: vendido ${money(bar.amount)}, ganancia ${money(bar.profit)}`} className={bar === active ? "is-active" : undefined} onMouseEnter={() => setShown(bar.key)} onFocus={() => setShown(bar.key)} onClick={() => setShown(bar.key)}>
            <span><i style={{ height: `${Math.max(0, bar.amount) / top * 100}%` }} /></span>
            <small>{index % every === 0 && (byMonth ? dayName(bar.key, { month: "short" }) : dayName(bar.key))}</small>
          </button>
        ))}
      </div>
    </section>
  );
}

export default function AdminReports() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const [period, setPeriod] = useState<Period>("month");
  const [range, setRange] = useState(() => rangeOf("month"));
  const [loaded, setLoaded] = useState<{ from: string; to: string; report: Report } | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [sort, setSort] = useState<keyof typeof sorts>("profit");
  const { from, to } = range;
  const valid = from !== "" && to !== "" && from <= to;

  useEffect(() => {
    if (!isAdmin || !valid) return;
    let active = true;
    setFailed(false);
    void getSupabaseBrowserClient()!.rpc("sales_report", { p_from: from, p_to: to }).then(({ data, error }) => {
      if (!active) return;
      if (error) console.error("No se pudo cargar el reporte.", error);
      setFailed(Boolean(error));
      if (!error) setLoaded({ from, to, report: data as Report });
    });
    return () => { active = false; };
  }, [from, isAdmin, to, valid]);

  if (!isAdmin) return <p>Solo la administración puede ver los reportes.</p>;

  const report = loaded?.from === from && loaded.to === to ? loaded.report : null;
  const rows = report?.products.filter((product) => plain(`${product.name} ${product.category ?? ""}`).includes(plain(search.trim()))).sort(sorts[sort].compare) ?? [];
  const totals = rows.reduce((sum, row) => ({ units: sum.units + row.units, amount: sum.amount + row.amount, cost: sum.cost + row.cost, profit: sum.profit + row.profit }), { units: 0, amount: 0, cost: 0, profit: 0 });

  return (
    <>
      <div className="staff-heading"><h1>Reportes de ventas</h1></div>
      <section className="staff-card report-filters">
        <div className="order-tabs" role="group" aria-label="Periodo">
          {(Object.keys(periods) as Period[]).map((key) => <button key={key} type="button" aria-pressed={period === key} onClick={() => { setPeriod(key); if (key !== "custom") setRange(rangeOf(key)); }}>{periods[key]}</button>)}
        </div>
        {period === "custom" && <div className="order-filters"><label>Desde<input type="date" max={to || today()} value={from} onChange={(event) => setRange({ from: event.target.value, to })} /></label><label>Hasta<input type="date" min={from || undefined} max={today()} value={to} onChange={(event) => setRange({ from, to: event.target.value })} /></label></div>}
        {valid ? <p>{from === to ? dayName(from, { dateStyle: "full" }) : `Del ${dayName(from, { dateStyle: "long" })} al ${dayName(to, { dateStyle: "long" })}`}</p> : <p className="order-due">Elige las dos fechas: la primera no puede ser después de la segunda.</p>}
      </section>
      {failed && <p className="staff-card staff-error" role="alert">No se pudo cargar el reporte. Recarga la página.</p>}
      {!report && valid && !failed && <p>Cargando…</p>}
      {report && (
        <>
          <div className="staff-stats">
            <div className="staff-card"><span>Ventas de productos</span><strong>{money(report.amount)}</strong><small>Sin el envío · {report.units.toLocaleString("es-DO")} unidades en {report.invoices.toLocaleString("es-DO")} {report.invoices === 1 ? "factura" : "facturas"}</small></div>
            <div className="staff-card"><span>Envíos cobrados</span><strong>{money(report.shipping)}</strong><small>Con los productos: {money(report.amount + report.shipping)} en total</small></div>
            <div className="staff-card"><span>Costo de lo vendido</span><strong>{money(report.cost)}</strong><small>Lo que te costó a ti</small></div>
            <div className="staff-card"><span>Ganancia</span><strong className={report.profit < 0 ? "order-due" : undefined}>{money(report.profit)}</strong><small>Ventas de productos menos su costo, sin el envío</small></div>
            <div className="staff-card"><span>Margen de beneficio</span><strong>{margin(report)}</strong><small>De cada RD$100 vendidos, lo que te queda</small></div>
            <div className="staff-card"><span>% ganado sobre el costo</span><strong>{percent(report.profit, report.cost)}</strong><small>Cuánto le sacas a lo que invertiste</small></div>
          </div>
          {report.without_cost !== 0 && <p className="staff-card voucher-warning">{report.without_cost} unidades vendidas no tienen costo registrado: cuentan como venta, pero no como ganancia.</p>}
          <SalesChart days={report.days} from={from} to={to} />
          <section className="staff-card">
            <header><h2>Productos vendidos</h2></header>
            {report.products.length === 0 ? <p>No hay ventas facturadas en estas fechas.</p> : (
              <>
                <div className="order-filters">
                  <label>Buscar<input type="search" placeholder="Producto o categoría" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
                  <label>Ordenar<select value={sort} onChange={(event) => setSort(event.target.value as keyof typeof sorts)}>{Object.entries(sorts).map(([key, { label }]) => <option key={key} value={key}>{label}</option>)}</select></label>
                </div>
                <div className="settlement-table report-table">
                  <table>
                    <thead><tr><th>Producto</th><th>Unidades</th><th>Vendido</th><th>Costo</th><th>Ganancia</th><th>% sobre el costo</th><th>Margen</th></tr></thead>
                    <tbody>
                      {rows.map((row) => (
                        <tr key={row.id}>
                          <td data-label="Producto"><strong>{row.name}</strong>{row.category && <small>{row.category}</small>}{row.returned > 0 && <small className="order-due">Ya restadas {row.returned} devueltas</small>}</td>
                          <td data-label="Unidades">{row.units.toLocaleString("es-DO")}</td>
                          <td data-label="Vendido">{money(row.amount)}</td>
                          <td data-label="Costo">{row.without_cost > 0 && row.cost === 0 ? "Sin costo" : money(row.cost)}</td>
                          <td data-label="Ganancia"><strong className={row.profit < 0 ? "order-due" : undefined}>{money(row.profit)}</strong></td>
                          <td data-label="% sobre el costo">{percent(row.profit, row.cost)}</td>
                          <td data-label="Margen">{margin(row)}</td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot><tr><td data-label="">Total · {rows.length} {rows.length === 1 ? "producto" : "productos"}</td><td data-label="Unidades">{totals.units.toLocaleString("es-DO")}</td><td data-label="Vendido">{money(totals.amount)}</td><td data-label="Costo">{money(totals.cost)}</td><td data-label="Ganancia">{money(totals.profit)}</td><td data-label="% sobre el costo">{percent(totals.profit, totals.cost)}</td><td data-label="Margen">{margin(totals)}</td></tr></tfoot>
                  </table>
                </div>
              </>
            )}
          </section>
          <section className="staff-card report-notes">
            <h2>Qué incluye</h2>
            <p>Cuenta lo ya entregado, en la fecha de su factura, con descuentos, ofertas y combos restados. Las devoluciones se restan el día en que se recogieron.</p>
            <p>El envío cobrado no cuenta como ganancia: ahí no está lo que te cuesta repartir.</p>
            <p>Por ejemplo, algo que te costó RD$100 y vendes en RD$150: ganas 50% sobre el costo, y tu margen es 33.3%.</p>
            {Number(report.coupons ?? 0) + Number(report.points ?? 0) > 0 && <p>Ya restados de las ventas: <strong>{money(Number(report.coupons))}</strong> en cupones y <strong>{money(Number(report.points))}</strong> en puntos usados.</p>}
            {report.pending.orders > 0 && <p>Todavía por entregar: <strong>{report.pending.orders} {report.pending.orders === 1 ? "pedido confirmado" : "pedidos confirmados"} por {money(report.pending.amount)}</strong>. Entrarán en el reporte al entregarse.</p>}
          </section>
        </>
      )}
    </>
  );
}
