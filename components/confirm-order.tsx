"use client";

import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { askOrderNotices } from "@/lib/ask-notices";
import { longDay } from "@/lib/calendar";
import { orderErrorText } from "@/lib/order-errors";
import { customerName, money, type Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { ServerCart } from "@/lib/use-cart";

/** Desde Pedidos: confirma un apartado por delivery sin entrar a editarlo. */
export default function ConfirmOrder({ order, onClose, onDone }: { order: Order; onClose: () => void; onDone: (text: string) => void }) {
  const [cart, setCart] = useState<ServerCart | null>(null);
  const [payment, setPayment] = useState<"cash" | "transfer">("cash");
  const [version, setVersion] = useState(0);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    // Pone los precios al día: se confirma por el total que se ve aquí.
    void supabase.rpc("get_cart", { p_customer: order.customer_id }).then(({ data, error }) => {
      if (!active) return;
      const current = data as ServerCart | null;
      if (error) {
        reportBackground("No se pudo cargar el apartado.", error);
        setErrorMessage("No se pudo cargar el pedido. Cierra e inténtalo otra vez.");
      } else if (current?.id !== order.id) {
        setCart(null);
        setErrorMessage("Este apartado ya no está abierto.");
      } else setCart(current);
    });
    return () => { active = false; };
  }, [order.customer_id, order.id, version]);

  const due = cart ? Math.max(0, Math.round((Number(cart.total) - Number(cart.paid) - Number(cart.credit ?? 0)) * 100) / 100) : 0;
  const home = order.customers;
  const place = cart?.delivery ?? home;
  const address = [place.address, place.sector, place.municipality, place.province].filter(Boolean).join(", ");

  async function confirm() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !cart) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("confirm_order", {
      p_order: cart.id, p_total: Number(cart.total), p_note: cart.note ?? "",
      p_checkout: { method: "delivery", payment: due === 0 ? "cash" : payment },
      p_delivery: cart.delivery ? { ...cart.delivery, permanent: false } : null,
      p_customer: order.customer_id,
    });
    if (error) {
      console.error("No se pudo confirmar el pedido.", error);
      setErrorMessage(orderErrorText(error.message) ?? "No se pudo confirmar. Inténtalo otra vez.");
      setBusy(false);
      setVersion((current) => current + 1);
      return;
    }
    const { data: placed } = await supabase.from("customer_orders").select("delivery_date").eq("number", Number(data)).maybeSingle<{ delivery_date: string | null }>();
    void askOrderNotices();
    onDone(`Pedido N.º ${data} de ${customerName(order)} confirmado.${placed?.delivery_date ? ` Fecha aproximada de entrega: ${longDay(placed.delivery_date)}.` : ""}`);
  }

  return (
    <div className="staff-dialog">
      <div role="alertdialog" aria-modal="true" aria-labelledby="confirm-title">
        <h2 id="confirm-title">¿Seguro que deseas confirmar el pedido N.º {order.number}?</h2>
        {!cart && !errorMessage && <p>Cargando…</p>}
        {cart && (
          <>
            <p><strong>{customerName(order)}</strong> · {cart.units} {cart.units === 1 ? "artículo" : "artículos"} · <strong>{money(Number(cart.total))}</strong>{due < Number(cart.total) && <><br />Debe {money(due)}</>}<br />Delivery a {address || "la dirección del cliente"}</p>
            {due > 0 && (
              <div className="order-charges">
                <label>¿Cómo paga al recibir?
                  <select disabled={busy} value={payment} onChange={(event) => setPayment(event.target.value as typeof payment)}>
                    <option value="cash">Efectivo</option>
                    <option value="transfer">Depósito o transferencia</option>
                  </select>
                </label>
              </div>
            )}
            <p>El cliente recibe su pre-factura. Si va por agencia, con pago mixto o a otra dirección, usa Editar.</p>
          </>
        )}
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons">
          <button className="staff-button" type="button" disabled={busy || !cart} onClick={() => void confirm()}>{busy ? "Un momento…" : "Aceptar"}</button>
          <button className="staff-button is-light" type="button" autoFocus disabled={busy} onClick={onClose}>Cancelar</button>
        </div>
      </div>
    </div>
  );
}
