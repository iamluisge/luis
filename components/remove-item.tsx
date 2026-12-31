"use client";

import { useState } from "react";
import MasterCodeField from "@/components/master-code-field";
import { askOrderNoticesSoon } from "@/lib/ask-notices";
import { masterCodeErrors, ownerCodeMissing, type MasterCodeResult } from "@/lib/master-code";
import { itemName, money, type OrderItem } from "@/lib/orders";
import { changeReasons, type ChangeReason } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const errors: Record<string, string> = {
  LAST_ITEM: "Es lo único que queda en el pedido. Si ya no va, la administración tiene que anularlo.",
  TRANSFER_IN_REVIEW: "Este pedido tiene una transferencia por revisar. La administración tiene que confirmarla o rechazarla antes.",
  WRONG_STATUS: "Este pedido ya no se está preparando. Recarga la página.",
  INVALID_QUANTITY: "Ese producto ya cambió. Ciérralo y ábrelo otra vez.",
};

/** Quita del pedido lo que no apareció o está dañado, sin salir del empaque. Pide el código máster, menos a la administración. */
export default function RemoveItem({ order, item, isAdmin, onClose, onRemoved }: { order: string; item: OrderItem; isAdmin: boolean; onClose: () => void; onRemoved: (notice: string) => Promise<void> }) {
  // Casi siempre se quita lo que falta por pasar.
  const [quantity, setQuantity] = useState(String(item.quantity - item.scanned || 1));
  const [reason, setReason] = useState<ChangeReason>("unavailable");
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const name = itemName(item);

  async function remove(masterCode: string) {
    const units = Number(quantity);
    if (busy || (!masterCode && !isAdmin)) return;
    if (!Number.isInteger(units) || units < 1 || units > item.quantity) return setErrorMessage(`Escribe una cantidad de 1 a ${item.quantity}.`);
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("remove_with_master_code", { p_order: order, p_variant: item.variant_id, p_quantity: units, p_reason: reason, p_code: masterCode });
    if (error) {
      console.error("No se pudo quitar el producto.", error);
      setBusy(false);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261231010000_remove_while_packing.sql." : errors[Object.keys(errors).find((key) => error.message.includes(key)) ?? ""] ?? "No se pudo quitar. Inténtalo otra vez.");
    }
    const { answer, total, refund } = data as { answer: MasterCodeResult; total: number; refund: number };
    if (answer !== "ok") {
      setCode("");
      setBusy(false);
      return setErrorMessage(isAdmin ? ownerCodeMissing : masterCodeErrors[answer]);
    }
    askOrderNoticesSoon();
    await onRemoved(`Se quitó ${units} × ${name}. El pedido ahora es de ${money(Number(total))}.${Number(refund) > 0 ? ` El cliente ya había pagado ${money(Number(refund))} de más: avísale a la administración.` : ""}`);
  }

  return (
    <div className="staff-dialog">
      <form role="dialog" aria-modal="true" aria-labelledby="remove-title" onSubmit={(event) => { event.preventDefault(); void remove(code); }}>
        <h2 id="remove-title">Quitar producto</h2>
        <p><strong translate="no">{name}</strong></p>
        {item.quantity > 1 && <label className="staff-field">¿Cuántas unidades se quitan? Tiene {item.quantity}<input required type="number" inputMode="numeric" min={1} max={item.quantity} step={1} value={quantity} onChange={(event) => setQuantity(event.target.value)} /></label>}
        <label className="staff-field">¿Por qué se quita?<select value={reason} onChange={(event) => setReason(event.target.value as ChangeReason)}>{Object.entries(changeReasons).map(([key, label]) => <option key={key} value={key}>{label}</option>)}</select></label>
        {!isAdmin && <MasterCodeField autoFocus busy={busy} value={code} onChange={setCode} onRead={(read) => void remove(read)} />}
        <p>{reason === "unavailable" || reason === "damaged" ? "No vuelve al inventario." : "Vuelve al inventario."} Al cliente le llega el aviso con el total nuevo en 1 minuto. Si fue un error, en ese minuto lo puedes volver a poner.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" autoFocus={isAdmin} disabled={busy || (!code && !isAdmin)}>{busy ? "Quitando…" : "Quitar"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </form>
    </div>
  );
}
