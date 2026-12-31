"use client";

import { useState } from "react";
import RemoveButton from "@/components/remove-button";
import VoucherCheck from "@/components/voucher-check";
import { reportBackground } from "@/lib/background-error";
import { uploadVoucher, voucherErrorText, type CheckedVoucher } from "@/lib/payments";
import { dueOf, money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Deposit = { id: string; amount: number; method: "cash" | "transfer" | "credit"; created_at: string; created_by_name: string | null };

/** Los abonos de un pedido. Solo administración puede poner o quitar. */
export default function OrderDeposits({ order, canEdit, onChanged }: { order: { id: string; number: number; total: number; paid: number }; canEdit: boolean; onChanged: () => void }) {
  const supabase = getSupabaseBrowserClient();
  const [open, setOpen] = useState(false);
  const [deposits, setDeposits] = useState<Deposit[] | null>(null);
  const [amount, setAmount] = useState("");
  const [method, setMethod] = useState<"cash" | "transfer">("cash");
  const [path, setPath] = useState("");
  const [voucher, setVoucher] = useState<CheckedVoucher | null>(null);
  const [keep, setKeep] = useState(true);
  const [removing, setRemoving] = useState<Deposit | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const due = dueOf(order);
  const excess = Math.max(0, Math.round((Number(amount) - due) * 100) / 100);

  async function load() {
    if (!supabase) return;
    const { data, error } = await supabase.from("customer_order_deposits").select("id, amount, method, created_at, created_by_name")
      .eq("order_id", order.id).is("removed_at", null).order("created_at").returns<Deposit[]>();
    if (error) {
      reportBackground("No se pudieron cargar los abonos.", error);
      setErrorMessage("No se pudieron cargar los abonos. Cierra y ábrelo otra vez.");
    } else setDeposits(data);
  }

  async function change(request: PromiseLike<{ error: { message: string } | null }>) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await request;
    setBusy(false);
    setRemoving(null);
    if (error) {
      console.error("No se pudo cambiar el abono.", error);
      setErrorMessage(voucherErrorText(error) || (error.message.includes("INVALID_DEPOSIT") ? "El abono no puede ser mayor que lo que debe." : error.message.includes("WRONG_STATUS") ? "Este pedido ya no acepta cambios en sus abonos." : "No se pudo guardar el abono. Inténtalo otra vez."));
      return;
    }
    setAmount("");
    setPath("");
    setVoucher(null);
    await load();
    onChanged();
  }

  async function upload(photo: File | undefined) {
    setPath("");
    setVoucher(null);
    if (!photo) return;
    setBusy(true);
    setErrorMessage("");
    try {
      setPath(await uploadVoucher(photo));
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "No se pudo subir la foto del comprobante. Inténtalo otra vez.");
    }
    setBusy(false);
  }

  const ready = !busy && Number(amount) > 0 && (excess === 0 || keep) && (method === "cash" || voucher !== null);

  function add() {
    if (supabase) void change(supabase.rpc("admin_add_deposit", { p_order: order.id, p_amount: Number(amount), p_method: method, p_keep_excess: keep, ...(method === "transfer" && { p_voucher: path, p_reference: voucher?.reference, p_hash: voucher?.hash }) }));
  }

  return (
    <>
      <button className="staff-button is-light" type="button" onClick={() => { setErrorMessage(""); setOpen(true); void load(); }}>{canEdit ? "Abonos" : "Ver abonos"}</button>
      {open && (
        <div className="staff-dialog" onKeyDown={(event) => { if (event.key === "Escape") setOpen(false); }}>
          <div role="dialog" aria-modal="true" aria-labelledby="deposits-title">
            <h2 id="deposits-title">Abonos del pedido N.º {order.number}</h2>
            <dl className="order-totals">
              <div><dt>Total</dt><dd>{money(Number(order.total))}</dd></div>
              <div><dt>Abonado</dt><dd className="is-paid">{money(Number(order.paid))}</dd></div>
              <div className="is-total"><dt>Debe</dt><dd>{money(due)}</dd></div>
            </dl>
            {deposits && deposits.length > 0 && (
              <ul className="staff-list">
                {deposits.map((deposit) => (
                  <li key={deposit.id}>
                    <span><strong>{money(Number(deposit.amount))}</strong> {deposit.method === "cash" ? "en efectivo" : deposit.method === "credit" ? "de su saldo a favor" : "por transferencia"}<small>{shortDate(deposit.created_at)}{deposit.created_by_name && ` · ${deposit.created_by_name}`}</small></span>
                    {canEdit && (removing?.id === deposit.id
                      ? <span className="staff-row-buttons"><button type="button" disabled={busy} onClick={() => supabase && void change(supabase.rpc("admin_remove_deposit", { p_deposit: deposit.id }))}>Sí, quitar</button><button type="button" onClick={() => setRemoving(null)}>No</button></span>
                      : <RemoveButton label={`Quitar el abono de ${money(Number(deposit.amount))}`} onClick={() => setRemoving(deposit)} />)}
                  </li>
                ))}
              </ul>
            )}
            {canEdit && due > 0 && (
              <div className="order-charges">
                <label>Monto (RD$)<input type="number" inputMode="decimal" min={0.01} step="0.01" value={amount} onChange={(event) => setAmount(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); if (ready) add(); } }} /></label>
                <label>¿Cómo pagó?<select value={method} onChange={(event) => setMethod(event.target.value as typeof method)}><option value="cash">Efectivo</option><option value="transfer">Transferencia</option></select></label>
                {method === "transfer" && <label className="is-wide">Foto del comprobante<input type="file" accept="image/*" disabled={busy} onChange={(event) => void upload(event.target.files?.[0])} /></label>}
                {method === "transfer" && path && <VoucherCheck key={path} path={path} expected={Number(amount)} onChecked={setVoucher} />}
                {excess > 0 && <label className="staff-check is-wide"><input type="checkbox" checked={keep} onChange={(event) => setKeep(event.target.checked)} />Pagó {money(excess)} de más: dejarlo como saldo a favor para su próximo pedido.</label>}
                <button className="staff-button" type="button" disabled={!ready} onClick={add}>{busy ? "Guardando…" : "Poner abono"}</button>
              </div>
            )}
            <p>Con un abono, el pedido no se elimina a los 9 días.</p>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <button className="staff-button is-light" type="button" onClick={() => setOpen(false)}>Cerrar</button>
          </div>
        </div>
      )}
    </>
  );
}
