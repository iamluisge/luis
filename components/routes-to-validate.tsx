"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Assigned = { id: string; route: string };
const plural = (count: number) => `${count} ${count === 1 ? "pedido" : "pedidos"}`;

/** Los pedidos que el delivery no ha recibido: solo la ruta y cuántos son. El detalle sale cuando los valida todos y firma. */
export default function RoutesToValidate({ staffId, refresh }: { staffId: string; refresh: unknown }) {
  const [assigned, setAssigned] = useState<Assigned[]>([]);
  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("dispatch_report", { p_driver: staffId }).then(({ data, error }) => {
      if (error) return console.warn("No se pudieron cargar las rutas por validar.", error);
      if (active) setAssigned((data as { orders: Assigned[] }).orders);
    });
    return () => { active = false; };
  }, [refresh, staffId]);
  if (assigned.length === 0) return null;
  const routes = new Map<string, number>();
  for (const { route } of assigned) routes.set(route, (routes.get(route) ?? 0) + 1);
  return (
    <section className="staff-card">
      <h2>Tienes {plural(assigned.length)} por validar</h2>
      <ul className="staff-list">{[...routes].map(([route, count]) => <li key={route}><strong>{route}</strong><span>{plural(count)}</span></li>)}</ul>
      <p>Pasa todos los paquetes y firma. Ahí te salen los datos de los clientes, para escribirles y entregarles.</p>
      <Link className="staff-button" href="/admin/despacho">Validar y firmar</Link>
    </section>
  );
}
