"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { couponValue, pointsMoveNames, type Coupon, type PointsMove } from "@/lib/benefits";
import { stateOfDates } from "@/lib/offers";
import { money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Holder = { id: string; code: string; customer: string; phone: string | null; balance: number; movements: PointsMove[] };
const tabs = { coupons: "Cupones", points: "Winky puntos de clientes" };
const empty = { code: "", kind: "percent" as Coupon["kind"], value: "", minimum: "", offers: false, starts: "", ends: "", max: "", each: "1" };
const states = { active: "Activo", scheduled: "Programado", ended: "Terminado" };
// Las casillas de fecha son de República Dominicana (UTC-4).
const toMoment = (value: string) => value ? new Date(`${value}:00-04:00`).toISOString() : null;
const count = (amount: number) => amount.toLocaleString("es-DO");
const missingFile = "Falta un paso: ejecuta en Supabase el archivo 20261226350000_points_and_coupons.sql.";

export default function AdminPoints() {
  const isAdmin = useStaff().role === "admin";
  const [tab, setTab] = useState<keyof typeof tabs>("coupons");
  if (!isAdmin) return <p>Solo la administración puede ver los Winky puntos y los cupones.</p>;
  return (
    <>
      <div className="staff-heading"><h1>Winky puntos y cupones</h1></div>
      <nav className="order-tabs" aria-label="Winky puntos y cupones">
        {(Object.keys(tabs) as (keyof typeof tabs)[]).map((key) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => setTab(key)}>{tabs[key]}</button>)}
      </nav>
      {tab === "coupons" ? <Coupons /> : <Points />}
    </>
  );
}

function Coupons() {
  const [coupons, setCoupons] = useState<Coupon[] | null>(null);
  const [form, setForm] = useState(empty);
  const [ending, setEnding] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_coupons");
    if (error) {
      reportBackground("No se pudieron cargar los cupones.", error);
      return setErrorMessage(error.code === "PGRST202" ? missingFile : "No se pudieron cargar los cupones. Recarga la página.");
    }
    setCoupons(data as Coupon[]);
  }, []);
  useEffect(() => { void load(); }, [load]);
  useLive(["customers"], load);

  async function run(name: string, values: Record<string, unknown>, success: string) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    setBusy(false);
    setEnding(null);
    if (error) {
      console.error("No se pudo guardar el cupón.", error);
      setErrorMessage(error.message.includes("COUPON_EXISTS") ? "Ya hay un cupón activo con ese código." : error.message.includes("INVALID_COUPON") ? "Revisa el código, el descuento y las fechas: la de fin debe ser después de hoy y de la de inicio." : "No se pudo guardar. Inténtalo otra vez.");
      return false;
    }
    setNotice(success);
    void load();
    return true;
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    if (await run("admin_add_coupon", {
      p_code: form.code, p_kind: form.kind, p_value: Number(form.value), p_minimum: Number(form.minimum || 0), p_include_offers: form.offers,
      p_starts: toMoment(form.starts), p_ends: toMoment(form.ends), p_max_uses: form.max ? Number(form.max) : null, p_per_customer: form.each ? Number(form.each) : null,
    }, `Cupón ${form.code} creado. Los clientes ya pueden escribirlo en su carrito.`)) setForm(empty);
  }

  return (
    <>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <h2>Crear un cupón</h2>
        <form className="offer-form" onSubmit={(event) => void save(event)}>
          <label className="staff-field">Código que escribe el cliente<input required minLength={3} maxLength={20} pattern="[A-ZÑ0-9\-]{3,20}" title="Letras, números o guiones, sin espacios ni acentos" autoComplete="off" placeholder="NAVIDAD10" value={form.code} onChange={(event) => setForm({ ...form, code: event.target.value.toUpperCase().replace(/\s/g, "") })} /></label>
          <label className="staff-field">Tipo de descuento<select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value as Coupon["kind"] })}><option value="percent">Porcentaje (%)</option><option value="amount">Monto fijo (RD$)</option></select></label>
          <label className="staff-field">{form.kind === "percent" ? "Porcentaje de descuento" : "Descuento (RD$)"}<input required type="number" inputMode="decimal" min={0.01} max={form.kind === "percent" ? 100 : undefined} step="0.01" value={form.value} onChange={(event) => setForm({ ...form, value: event.target.value })} /></label>
          <label className="staff-field">Compra mínima (RD$, opcional)<input type="number" inputMode="decimal" min={0} step="0.01" placeholder="Sin mínimo" value={form.minimum} onChange={(event) => setForm({ ...form, minimum: event.target.value })} /></label>
          <label className="staff-field">Empieza (vacío: ahora)<input type="datetime-local" value={form.starts} onChange={(event) => setForm({ ...form, starts: event.target.value })} /></label>
          <label className="staff-field">Termina (vacío: hasta que lo quites)<input type="datetime-local" min={form.starts || undefined} value={form.ends} onChange={(event) => setForm({ ...form, ends: event.target.value })} /></label>
          <label className="staff-field">Veces que puede usarlo cada cliente<input type="number" inputMode="numeric" min={1} step={1} placeholder="Sin límite" value={form.each} onChange={(event) => setForm({ ...form, each: event.target.value })} /></label>
          <label className="staff-field">Usos en total, entre todos (opcional)<input type="number" inputMode="numeric" min={1} step={1} placeholder="Sin límite" value={form.max} onChange={(event) => setForm({ ...form, max: event.target.value })} /></label>
          <label className="staff-check"><input type="checkbox" checked={form.offers} onChange={(event) => setForm({ ...form, offers: event.target.checked })} /> También descuenta los productos en oferta</label>
          <button className="staff-button" type="submit" disabled={busy}>Crear cupón</button>
        </form>
        <p>Va un cupón por pedido. Se suma al 5% de descuento de las compras grandes y a los Winky puntos del cliente. El envío no se descuenta.</p>
      </section>
      <section className="staff-card">
        <h2>Cupones creados</h2>
        {!coupons && !errorMessage && <p>Cargando…</p>}
        {coupons?.length === 0 && <p>Todavía no hay cupones.</p>}
        {coupons && coupons.length > 0 && (
          <ul className="contact-list">
            {coupons.map((coupon) => {
              const state = !coupon.is_active || (coupon.max_uses !== null && coupon.uses >= coupon.max_uses) ? "ended" : stateOfDates(coupon.starts_at, coupon.ends_at);
              return (
                <li key={coupon.id} className={state === "ended" ? "is-gone" : undefined}>
                  <span><strong>{coupon.code}</strong><small>{couponValue(coupon)}{Number(coupon.minimum) > 0 && ` en compras desde ${money(Number(coupon.minimum))}`}{coupon.include_offers && " · también en ofertas"}</small></span>
                  <span><strong>Usado {count(coupon.uses)} {coupon.uses === 1 ? "vez" : "veces"}{coupon.max_uses !== null && ` de ${count(coupon.max_uses)}`}</strong><small>{coupon.uses > 0 && `Descontó ${money(Number(coupon.given))} · `}{state === "scheduled" ? `Empieza el ${shortDate(coupon.starts_at)}` : coupon.ends_at ? `Termina el ${shortDate(coupon.ends_at)}` : "Sin fecha de fin"}</small></span>
                  <span className="order-actions"><span className={`staff-pill${state === "active" ? " is-done" : state === "ended" ? " is-out" : ""}`}>{states[state]}</span>{state !== "ended" && (ending === coupon.id ? <><button className="staff-button" type="button" disabled={busy} onClick={() => void run("admin_end_coupon", { p_coupon: coupon.id }, `Cupón ${coupon.code} terminado.`)}>Sí, terminar</button><button className="staff-button is-light" type="button" onClick={() => setEnding(null)}>No</button></> : <button className="staff-button is-light" type="button" onClick={() => setEnding(coupon.id)}>Terminar</button>)}</span>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </>
  );
}

function Points() {
  const [text, setText] = useState("");
  const [search, setSearch] = useState("");
  const [holders, setHolders] = useState<Holder[] | null>(null);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  useEffect(() => {
    const timer = window.setTimeout(() => setSearch(text), 300);
    return () => window.clearTimeout(timer);
  }, [text]);
  const load = useCallback(async (isCurrent: () => boolean = () => true) => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_points", { p_search: search });
    if (!isCurrent()) return;
    if (error) {
      reportBackground("No se pudieron cargar los puntos.", error);
      return setErrorMessage(error.code === "PGRST202" ? missingFile : "No se pudieron cargar los Winky puntos. Recarga la página.");
    }
    setErrorMessage("");
    setHolders(data as Holder[]);
  }, [search]);
  useEffect(() => {
    let active = true;
    void load(() => active);
    return () => { active = false; };
  }, [load]);
  useLive(["customers"], load);

  return (
    <>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <p>El cliente gana 1 Winky punto por cada RD$100 facturados en productos, sin contar el envío. Cada Winky punto vale RD$1 y se usan desde 1,000. Si devuelve algo, se le quitan los Winky puntos de lo devuelto.</p>
        <div className="payment-filters"><label className="staff-field">Buscar<input type="search" autoComplete="off" placeholder="Nombre, código o teléfono" value={text} onChange={(event) => setText(event.target.value)} /></label></div>
        {!holders && !errorMessage && <p role="status">Cargando…</p>}
        {holders?.length === 0 && <p>{search ? "No hay clientes con ese nombre." : "Todavía ningún cliente tiene Winky puntos. Los ganan cuando se les entrega un pedido."}</p>}
        {holders && holders.length > 0 && <ul className="payment-list">{holders.map((holder) => <PointsRow key={holder.id} holder={holder} onChanged={(message) => { setNotice(message); void load(); }} />)}</ul>}
      </section>
    </>
  );
}

function PointsRow({ holder, onChanged }: { holder: Holder; onChanged: (message: string) => void }) {
  const [action, setAction] = useState<"add" | "remove" | null>(null);
  const [amount, setAmount] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_adjust_points", { p_customer: holder.id, p_amount: action === "add" ? Number(amount) : -Number(amount), p_note: note });
    setBusy(false);
    if (error) {
      console.error("No se pudieron cambiar los puntos.", error);
      return setErrorMessage(error.message.includes("POINTS_SPENT") ? "El cliente no tiene tantos Winky puntos." : "No se pudieron cambiar los Winky puntos. Inténtalo otra vez.");
    }
    setAction(null);
    setAmount("");
    setNote("");
    onChanged(`Winky puntos de ${holder.customer} actualizados.`);
  }

  return (
    <li>
      <span className="payment-amount"><strong>{count(holder.balance)}</strong><small>Winky puntos</small></span>
      <span><strong>{holder.customer}</strong><small>{holder.code}{holder.balance >= 1000 && " · ya puede usarlos"}</small></span>
      <span>
        {holder.movements.length > 0 && (
          <details><summary>Ver movimientos</summary>
            <ul>{holder.movements.map((move) => <li key={move.id}><strong>{move.amount > 0 ? "+" : "−"}{count(Math.abs(move.amount))}</strong> {pointsMoveNames[move.kind].replace("tu compra", "su compra").replace("tu cuenta", "su cuenta")}{move.order_number && ` · Pedido N.º ${move.order_number}`}{move.note && ` · ${move.note}`}<small>{shortDate(move.created_at)}{move.created_by_name && ` · ${move.created_by_name}`}</small></li>)}</ul>
          </details>
        )}
      </span>
      <span className="payment-actions">
        <button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setAction(action === "add" ? null : "add"); }}>Dar Winky puntos</button>
        {holder.balance > 0 && <button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setAction(action === "remove" ? null : "remove"); }}>Quitar</button>}
      </span>
      {action && (
        <form className="payment-credit-form" onSubmit={(event) => void save(event)}>
          <label className="staff-field">{action === "add" ? "Winky puntos que le das" : "Winky puntos que le quitas"}<input autoFocus required type="number" inputMode="numeric" min={1} max={action === "remove" ? holder.balance : 1000000} step={1} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <label className="staff-field">¿Por qué?<input required minLength={3} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></label>
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
          {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        </form>
      )}
    </li>
  );
}
