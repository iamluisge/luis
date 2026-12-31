"use client";

import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { money } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type BestSeller = { id: string; name: string; price: number | null; units: number; stock: number };

/** Lo que más se vende, para que la vendedora lo ofrezca. */
export default function BestSellers() {
  const [products, setProducts] = useState<BestSeller[] | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("staff_best_sellers").then(({ data, error }) => {
      if (error) reportBackground("No se pudo cargar lo más vendido.", error);
      if (!active) return;
      setFailed(Boolean(error));
      setProducts(data as BestSeller[] | null);
    });
    return () => { active = false; };
  }, []);
  return (
    <section className="staff-card">
      <header><h2>🔥 Lo más vendido</h2><span>Últimos 30 días</span></header>
      {failed && <p className="staff-error" role="alert">No se pudo cargar. Recarga la página.</p>}
      {products?.length === 0 && <p>Todavía ningún producto llega a 25 unidades vendidas en 30 días.</p>}
      {products && products.length > 0 && (
        <ol className="best-sellers">
          {products.map((product) => <li key={product.id}><span><strong>{product.name}</strong><small>{product.units.toLocaleString("es-DO")} vendidos · {product.price === null ? "sin precio" : money(Number(product.price))}</small></span><span className={`staff-pill${product.stock === 0 ? " is-out" : ""}`}>{product.stock === 0 ? "Agotado" : `Quedan ${product.stock.toLocaleString("es-DO")}`}</span></li>)}
        </ol>
      )}
    </section>
  );
}
