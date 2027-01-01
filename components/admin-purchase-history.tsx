"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Purchase = {
  id: string;
  number: number;
  purchased_on: string;
  invoice_number: string | null;
  total: number;
  cancelled_at: string | null;
  suppliers: { name: string } | null;
  purchase_items: { variant_id: string; quantity: number; unit_cost: number; inventory_variants: { color: string; design: string; size: string; inventory_products: { name: string } | null } | null }[];
};

const pageSize = 30;
const money = (amount: number) => new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP" }).format(amount);
const day = (date: string) => date.split("-").reverse().join("/");

export default function AdminPurchaseHistory() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [purchases, setPurchases] = useState<Purchase[] | null>(null);
  const [limit, setLimit] = useState(pageSize);
  const [confirming, setConfirming] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase
      .from("purchases")
      .select("id, number, purchased_on, invoice_number, total, cancelled_at, suppliers(name), purchase_items(variant_id, quantity, unit_cost, inventory_variants(color, design, size, inventory_products(name)))")
      .order("number", { ascending: false })
      .limit(limit)
      .returns<Purchase[]>();
    if (error) {
      reportBackground("No se pudo cargar el historial de compras.", error);
      setErrorMessage("No se pudo cargar el historial. Recarga la página.");
      return;
    }
    setPurchases(data);
  }, [supabase, limit]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);
  useLive(["products"], load, { on: isAdmin });

  if (!isAdmin) return <p>Solo la administración puede ver las compras.</p>;

  async function cancel(purchase: Purchase) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_cancel_purchase", { p_purchase: purchase.id });
    setBusy(false);
    setConfirming("");
    if (error) {
      console.error("No se pudo anular la compra.", error);
      setErrorMessage(error.message.includes("STOCK_ALREADY_USED")
        ? "No se puede anular: ya no quedan todas las unidades de esa compra."
        : "No se pudo anular la compra. Inténtalo otra vez.");
      return;
    }
    setNotice(`Compra ${purchase.number} anulada. Sus unidades se restaron y el costo promedio se ajustó.`);
    await load();
  }

  return (
    <>
      <div className="staff-heading"><h1>Historial de compras</h1></div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card purchase-history">
        {!purchases && !errorMessage && <p>Cargando…</p>}
        {purchases?.length === 0 && <p>Todavía no hay compras registradas.</p>}
        {purchases?.map((purchase) => (
          <details key={purchase.id}>
            <summary>
              <strong>N.º {purchase.number}</strong>
              <span>{day(purchase.purchased_on)}</span>
              <span>{purchase.suppliers?.name}{purchase.cancelled_at && <> <span className="staff-pill is-out">Anulada</span></>}</span>
              <strong>{money(Number(purchase.total))}</strong>
            </summary>
            {purchase.invoice_number && <p>Factura {purchase.invoice_number}</p>}
            <ul className="staff-list">
              {purchase.purchase_items.map((item) => (
                <li key={item.variant_id}>
                  <span>{[item.inventory_variants?.inventory_products?.name, item.inventory_variants?.color, item.inventory_variants?.design, item.inventory_variants?.size].filter(Boolean).join(" · ")}</span>
                  <span>{item.quantity.toLocaleString("es-DO")} × {money(Number(item.unit_cost))}</span>
                </li>
              ))}
            </ul>
            {!purchase.cancelled_at && (
              <div className="staff-form-buttons">
                {confirming === purchase.id ? (
                  <>
                    <button className="staff-button" type="button" disabled={busy} onClick={() => void cancel(purchase)}>Sí, anular y restar las unidades</button>
                    <button className="staff-button is-light" type="button" onClick={() => setConfirming("")}>No</button>
                  </>
                ) : <button className="staff-button is-light" type="button" onClick={() => setConfirming(purchase.id)}>Anular compra</button>}
              </div>
            )}
          </details>
        ))}
        {purchases?.length === limit && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + pageSize)}>Ver más</button>}
      </section>
    </>
  );
}
