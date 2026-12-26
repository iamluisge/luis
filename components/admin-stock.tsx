"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import BestSellers from "@/components/best-sellers";
import ItemPhoto from "@/components/item-photo";
import { lowStockLimit } from "@/lib/limits";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Low = { id: string; name: string; option: string; stock: number; sold: number };
type Fast = { id: string; name: string; stock: number; sold: number; days: number };
const tabs = { rapido: "Se agota rápido", poca: "Poca existencia", vendidos: "🔥 Más vendidos" };
type Tab = keyof typeof tabs;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** La mercancía que hay que reponer o empujar. */
export default function AdminStock() {
  const staff = useStaff();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const [tab, setTab] = useState<Tab>("rapido");
  const [stock, setStock] = useState<{ low: Low[]; fast: Fast[] } | null>(null);
  const [filter, setFilter] = useState("");
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const asked = new URLSearchParams(window.location.search).get("ver");
    if (asked && asked in tabs) setTab(asked as Tab);
  }, []);
  useEffect(() => {
    if (!canUse) return;
    let active = true;
    void getSupabaseBrowserClient()!.rpc("stock_watch").then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar las existencias.", error);
      if (!active) return;
      setFailed(Boolean(error));
      if (!error) setStock(data as typeof stock);
    });
    return () => { active = false; };
  }, [canUse]);
  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  const matches = (item: { name: string }) => plain(item.name).includes(plain(filter.trim()));
  const fast = stock?.fast.filter(matches) ?? [];
  const low = stock?.low.filter(matches) ?? [];
  const units = (count: number) => count === 0 ? "Agotado" : count === 1 ? "Queda 1" : `Quedan ${count.toLocaleString("es-DO")}`;
  return (
    <>
      <div className="staff-heading"><h1>Existencias</h1>{staff.role === "admin" && <Link className="staff-button" href="/admin/compras">Registrar compra</Link>}</div>
      <div className="order-tabs" role="group" aria-label="Existencias">
        {(Object.keys(tabs) as Tab[]).map((key) => <button key={key} type="button" aria-pressed={tab === key} onClick={() => { setTab(key); window.history.replaceState(null, "", `/admin/existencias?ver=${key}`); }}>{tabs[key]}{stock && key === "rapido" && <b>{stock.fast.length}</b>}{stock && key === "poca" && <b>{stock.low.length}</b>}</button>)}
      </div>
      {tab === "vendidos" ? <BestSellers /> : (
        <section className="staff-card">
          <p>{tab === "rapido" ? "Al ritmo en que se vendieron en los últimos 14 días, se acaban en 10 días o menos." : `Colores o tallas a los que les quedan ${lowStockLimit} unidades o menos.`}</p>
          <label className="staff-field">Buscar<input type="search" value={filter} onChange={(event) => setFilter(event.target.value)} /></label>
          {failed && <p className="staff-error" role="alert">No se pudieron cargar las existencias. Recarga la página.</p>}
          {!stock && !failed && <p>Cargando…</p>}
          {stock && (tab === "rapido" ? fast : low).length === 0 && <p>{filter ? "Nada coincide con la búsqueda." : tab === "rapido" ? "Ningún producto se está agotando rápido." : "Ningún artículo tiene poca existencia."}</p>}
          <ul className="staff-list">
            {tab === "rapido"
              ? fast.map((item) => <li key={item.id}><span><strong>{item.name}</strong><small>{item.sold} vendidos en 14 días · se acaba en {item.days <= 1 ? "1 día" : `unos ${item.days} días`}</small></span><span className="staff-pill is-out">{units(item.stock)}</span></li>)
              : low.map((item) => { const name = [item.name, item.option].filter(Boolean).join(" · "); return <li key={item.id}><span><ItemPhoto variantId={item.id} name={name}>{name}</ItemPhoto><small>{item.sold === 0 ? "Sin ventas en 14 días" : `${item.sold} vendidos en 14 días`}</small></span><span className={`staff-pill${item.stock === 0 ? " is-out" : ""}`}>{units(item.stock)}</span></li>; })}
          </ul>
        </section>
      )}
    </>
  );
}
