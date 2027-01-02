"use client";

import Link from "next/link";
import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import BestSellers from "@/components/best-sellers";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { lowStockLimit } from "@/lib/limits";
import { catalogScreen, keep, recall } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type StockProduct = {
  id: string;
  name: string;
  category: string | null;
  retail_price: number | null;
  needs_data: boolean;
  is_listed: boolean;
  inventory_variants: { color: string; design: string; size: string; stock: number }[];
};

const quickActions = [
  { label: "En vivo", hint: "Quién está en la página ahora", href: "/admin/en-vivo", icon: "M12 14a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 16a6 6 0 0 1 0-8M16 8a6 6 0 0 1 0 8M5 19a10 10 0 0 1 0-14M19 5a10 10 0 0 1 0 14", roles: ["admin"] },
  { label: "Clientes", hint: "Registrar y buscar", href: "/admin/clientes", icon: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4 21c0-4 3-6 8-6s8 2 8 6", roles: ["admin", "seller"] },
  { label: "Nuevo pedido", hint: "Apartar o confirmar", href: "/admin/pedidos/nuevo", icon: "M6 3h12v18H6ZM12 8v8M8 12h8", roles: ["admin", "seller"] },
  { label: "Pedidos", hint: "Ver por estado y ruta", href: "/admin/pedidos", icon: "M6 3h12v18H6ZM9 8h6M9 12h6M9 16h4", roles: ["admin", "seller", "packer"] },
  { label: "Enviar catálogo", hint: "Por WhatsApp a un cliente", href: "/admin/catalogo", icon: "M21 4 10 15M21 4l-7 17-4-6-6-4Z", roles: ["admin", "seller"] },
  { label: "Clientes por avisar", hint: "Rutas de hoy y apartados", href: "/admin/avisos", icon: "M4 5h16v11H9l-5 4ZM8 9h8M8 12h5", roles: ["admin", "seller"] },
  { label: "Asignar pedidos al delivery", hint: "Por ruta o por pedido", href: "/admin/despacho", icon: "M3 7h11v9H3ZM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", roles: ["admin"] },
  { label: "Imprimir pre-facturas", hint: "Pasan a Recolectando", href: "/admin/pedidos?estado=confirmed", icon: "M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7Z", roles: ["packer"] },
  { label: "Reimprimir hojas", hint: "Hojas de embalaje", href: "/admin/hojas", icon: "M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7Z", roles: ["packer"] },
  { label: "Mis entregas", hint: "Entregar y cobrar", href: "/admin/entregas", icon: "M3 7h11v9H3ZM14 10h4l3 3v3h-7M7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z", roles: ["delivery"] },
  { label: "Registrar producto", hint: "Fotos, colores y tallas", href: "/admin/productos", icon: "M12 3l8 4.5v9L12 21l-8-4.5v-9ZM12 9v6M9 12h6", roles: ["admin"] },
  { label: "Existencias", hint: "Qué se está agotando", href: "/admin/existencias", icon: "M4 20h16M6 16v-3M11 16V9M16 16V5M4 5l5 4", roles: ["admin", "seller"] },
  { label: "Pagos y depósitos", hint: "Por confirmar y saldos", href: "/admin/pagos", icon: "M3 6h18v12H3ZM3 10h18M7 15h4", roles: ["admin"] },
  { label: "Reportes", hint: "Ventas y ganancias", href: "/admin/reportes", icon: "M4 20h16M7 16v-5M12 16V6M17 16v-8", roles: ["admin"] },
  { label: "Empleados", hint: "Puestos y accesos", href: "/admin/empleados", icon: "M9 11a3 3 0 1 0 0-6 3 3 0 0 0 0 6ZM3 20c0-4 2-6 6-6s6 2 6 6M18 8v6M15 11h6", roles: ["admin"] },
  { label: "Impresora", hint: "Papel y prueba", href: "/admin/impresora", icon: "M7 9V3h10v6M7 17H4V9h16v8h-3M7 14h10v7H7Z", roles: ["admin"] },
];
const formatPrice = (amount: number) =>
  new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP", maximumFractionDigits: 0 }).format(amount);
const stockOf = (product: StockProduct) => product.inventory_variants.reduce((total, variant) => total + variant.stock, 0);

export default function AdminDashboard() {
  const staff = useStaff();
  const [inventory, setInventory] = useState<StockProduct[] | null>(() => recall<StockProduct[]>(staff.id, catalogScreen) ?? null);
  /** Sube cuando hay algo nuevo, para volver a pedirlo. */
  const [round, setRound] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (staff.role !== "admin") return;
    let active = true;
    async function load() {
      try {
        const { data } = await getSupabaseBrowserClient()!.auth.getSession();
        const response = await fetch("/api/inventory/products", {
          headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` },
          cache: "no-store",
        });
        const result = await response.json() as { products?: StockProduct[]; error?: string };
        if (!response.ok || !result.products) throw new Error(result.error ?? `HTTP ${response.status}`);
        keep(staff.id, catalogScreen, result.products);
        if (active) setInventory(result.products);
      } catch (error) {
        reportBackground("No se pudo cargar el resumen del inventario.", error);
        if (active) setFailed(true);
      }
    }
    void load();
    return () => { active = false; };
  }, [round, staff.id, staff.role]);
  useLive(["products"], () => setRound((current) => current + 1), { on: staff.role === "admin", gap: 20 });

  const lowStock = (inventory ?? []).flatMap((product) => product.inventory_variants
    .filter((variant) => variant.stock <= lowStockLimit)
    .map((variant) => ({
      key: [product.id, variant.color, variant.design, variant.size].join("|"),
      name: [product.name, variant.color, variant.design, variant.size].filter(Boolean).join(" · "),
      stock: variant.stock,
    })))
    .sort((first, second) => first.stock - second.stock);
  const products = inventory ?? [];
  const units = products.reduce((total, product) => total + stockOf(product), 0);
  const value = products.reduce((total, product) => total + stockOf(product) * Number(product.retail_price), 0);
  const categories = [...new Set(products.flatMap((product) => product.category ?? []))]
    .map((name) => ({ name, units: products.filter((product) => product.category === name).reduce((total, product) => total + stockOf(product), 0) }))
    .sort((first, second) => second.units - first.units);
  const largest = Math.max(1, ...categories.map((category) => category.units));
  const isAdmin = staff.role === "admin";
  const show = (text: string | number) => inventory ? text : "—";

  return (
    <>
      <div className="staff-heading"><div><h1>Hola, {staff.name.split(" ")[0]}</h1><p className="staff-lead">{new Intl.DateTimeFormat("es-DO", { dateStyle: "full" }).format(new Date())}</p></div></div>

      <div className="staff-actions">
        {quickActions.filter((action) => action.roles.includes(staff.role)).map((action) => (
          <Link className="staff-action" key={action.href} href={action.href}>
            <svg className="staff-icon" viewBox="0 0 24 24" aria-hidden="true"><path d={action.icon} /></svg>
            <span><strong>{action.label}</strong><small>{action.hint}</small></span>
          </Link>
        ))}
      </div>

      {(isAdmin || staff.role === "seller") && <BestSellers />}

      {isAdmin && failed && (
        <div className="staff-card" role="alert">
          <h2>No se pudo cargar el inventario</h2>
          <p>Comprueba tu conexión e inténtalo otra vez.</p>
          <button className="staff-button" type="button" onClick={() => window.location.reload()}>Reintentar</button>
        </div>
      )}

      {isAdmin && (
        <>
          <div className="staff-stats" aria-busy={!inventory && !failed}>
            <div className="staff-card"><span>Productos</span><strong>{show(products.length)}</strong>{products.some((product) => product.needs_data) && <Link href="/admin/productos">{products.filter((product) => product.needs_data).length} por completar</Link>}</div>
            <div className="staff-card"><span>Unidades en existencia</span><strong>{show(units.toLocaleString("es-DO"))}</strong></div>
            <div className="staff-card"><span>Valor a precio de venta</span><strong>{show(formatPrice(value))}</strong></div>
            <div className="staff-card"><span>Publicados en la web</span><strong>{show(products.filter((product) => product.is_listed).length)}</strong></div>
          </div>
          {inventory && (
            <div className="staff-columns">
              <section className="staff-card">
                <header><h2>Unidades por categoría</h2></header>
                {categories.length > 0 ? (
                  <dl className="staff-bars">
                    {categories.map((category) => (
                      <div key={category.name} title={`${category.name}: ${category.units} unidades`}>
                        <dt>{category.name}</dt>
                        <dd>{category.units.toLocaleString("es-DO")}</dd>
                        <span className="staff-track" aria-hidden="true"><i style={{ width: `${category.units / largest * 100}%` }} /></span>
                      </div>
                    ))}
                  </dl>
                ) : <p>Registra tu primer producto para ver el resumen.</p>}
              </section>
              <section className="staff-card">
                <header><h2>Poca existencia</h2><Link href="/admin/existencias?ver=poca">Ver todo</Link></header>
                {lowStock.length > 0 ? (
                  <ul className="staff-list">
                    {lowStock.slice(0, 8).map((item) => (
                      <li key={item.key}>
                        <span>{item.name}</span>
                        <span className={`staff-pill${item.stock === 0 ? " is-out" : ""}`}>{item.stock === 0 ? "Agotado" : `Quedan ${item.stock}`}</span>
                      </li>
                    ))}
                  </ul>
                ) : <p>{products.length === 0 ? "Todavía no hay productos registrados." : `Ningún producto tiene ${lowStockLimit} unidades o menos.`}</p>}
              </section>
            </div>
          )}
        </>
      )}
    </>
  );
}
