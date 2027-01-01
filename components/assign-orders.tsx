"use client";

import Link from "next/link";
import { useCallback, useEffect, useState } from "react";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Candidate = { id: string; number: number; packages: number; customer: string; place: string | null; route: string; driver: string | null };

/** Administración elige las rutas, o pedidos sueltos, que se lleva un delivery. Después él valida paquete por paquete y firma. */
export default function AssignOrders({ driver, name, onAssigned }: { driver: string; name: string; onAssigned: (count: number) => Promise<void> }) {
  const [orders, setOrders] = useState<Candidate[] | null>(null);
  const [returned, setReturned] = useState(0);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [search, setSearch] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("orders_to_assign", { p_driver: driver });
    if (error) {
      reportBackground("No se pudieron cargar los pedidos por asignar.", error);
      return setErrorMessage("No se pudieron cargar los pedidos por asignar. Recarga la página.");
    }
    const answer = data as { orders: Candidate[]; returned: number };
    setOrders(answer.orders);
    setReturned(answer.returned);
    setSelected((current) => new Set(answer.orders.filter((order) => current.has(order.id)).map((order) => order.id)));
  }, [driver]);
  useEffect(() => { void load(); }, [load]);
  useLive(["orders", "deliveries"], load);

  function toggle(ids: string[], on: boolean) {
    setSelected((current) => {
      const next = new Set(current);
      ids.forEach((id) => on ? next.add(id) : next.delete(id));
      return next;
    });
  }

  async function assign() {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("assign_orders", { p_orders: [...selected], p_driver: driver });
    setBusy(false);
    if (error) {
      console.error("No se pudieron asignar los pedidos.", error);
      return setErrorMessage("No se pudieron asignar. Inténtalo otra vez.");
    }
    const count = selected.size;
    setSelected(new Set());
    setSearch("");
    await Promise.all([load(), onAssigned(count)]);
  }

  if (!orders) return errorMessage ? <p className="staff-card staff-error" role="alert">{errorMessage}</p> : <p className="staff-card">Cargando pedidos empacados…</p>;
  // Una ruta trae solo lo que no tiene delivery; lo de otro delivery se cambia pedido por pedido.
  const free = orders.filter((order) => !order.driver);
  const routes = [...new Set(free.map((order) => order.route))];
  const text = search.trim().toLowerCase();
  const matching = text ? orders.filter((order) => `${order.number} ${order.customer} ${order.route} ${order.place ?? ""}`.toLowerCase().includes(text)) : free;
  const packages = orders.filter((order) => selected.has(order.id)).reduce((sum, order) => sum + order.packages, 0);

  return (
    <section className="staff-card assign-orders">
      <h2>¿Qué se lleva {name}?</h2>
      {returned > 0 && <p className="voucher-warning">{returned === 1 ? "Hay 1 pedido devuelto" : `Hay ${returned} pedidos devueltos`} a la tienda sin decidir. <Link href="/admin/pedidos?estado=packed">Decide en Pedidos</Link> si {returned === 1 ? "sale" : "salen"} otra vez.</p>}
      {orders.length === 0 ? <p>No hay más pedidos empacados por asignar.</p> : (
        <>
          {routes.length > 0 && (
            <div className="assign-routes" role="group" aria-label="Rutas">
              {routes.map((route) => {
                const group = free.filter((order) => order.route === route);
                const all = group.every((order) => selected.has(order.id));
                return <button key={route} type="button" aria-pressed={all} onClick={() => toggle(group.map((order) => order.id), !all)}>{all && "✓ "}{route} <b>{group.length}</b></button>;
              })}
            </div>
          )}
          <label className="staff-field">Buscar un pedido específico<input type="search" autoComplete="off" placeholder="N.º de pedido o cliente" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
          {matching.length === 0 ? <p>{text ? "Ningún pedido empacado coincide." : "Los demás pedidos empacados ya tienen delivery. Búscalos por número para cambiarlos."}</p> : (
            <ul className="assign-list">
              {matching.map((order) => (
                <li key={order.id}><label>
                  <input type="checkbox" checked={selected.has(order.id)} onChange={(event) => toggle([order.id], event.target.checked)} />
                  <span><strong>N.º {order.number} · {order.customer}</strong><small>{order.route}{order.place && ` · ${order.place}`}</small>{order.driver && <small className="order-due">Lo tiene asignado {order.driver}: se le quitará</small>}</span>
                  <small>{order.packages} {order.packages === 1 ? "paquete" : "paquetes"}</small>
                </label></li>
              ))}
            </ul>
          )}
        </>
      )}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {selected.size > 0 && <button className="staff-button" type="button" disabled={busy} onClick={() => void assign()}>{busy ? "Un momento…" : `Asignar ${selected.size === 1 ? "1 pedido" : `${selected.size} pedidos`} a ${name} (${packages} ${packages === 1 ? "paquete" : "paquetes"})`}</button>}
    </section>
  );
}
