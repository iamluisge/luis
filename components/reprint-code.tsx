"use client";

import { useState } from "react";
import MasterCodeField from "@/components/master-code-field";
import { reportBackground } from "@/lib/background-error";
import { masterCodeErrors, reprintCodeMissing, type MasterCodeResult } from "@/lib/master-code";
import type { Order } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Pide el código máster antes de reimprimir hojas de embalaje. Al administrador principal no se le muestra. */
export default function ReprintCode({ orders, onClose, onAllowed }: { orders: Order[]; onClose: () => void; onAllowed: () => void }) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function check(written: string) {
    if (!written || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("authorize_reprint", { p_orders: orders.map((order) => order.id), p_code: written });
    setBusy(false);
    if (!error && data === "ok") return onAllowed();
    setCode("");
    if (!error) return setErrorMessage(masterCodeErrors[data as Exclude<MasterCodeResult, "ok">]);
    reportBackground("No se pudo comprobar el código máster.", error);
    setErrorMessage(error.code === "PGRST202" ? reprintCodeMissing : error.message.includes("WRONG_STATUS") ? "Ese pedido ya cambió de estado." : "No se pudo comprobar el código. Inténtalo otra vez.");
  }

  return (
    <div className="staff-dialog">
      <form role="dialog" aria-modal="true" aria-labelledby="reprint-title" onSubmit={(event) => { event.preventDefault(); void check(code); }}>
        <h2 id="reprint-title">Reimprimir hojas de embalaje</h2>
        <p>{orders.length === 1 ? `Pedido N.º ${orders[0].number}` : `${orders.length} pedidos`}</p>
        <MasterCodeField autoFocus busy={busy} value={code} onChange={setCode} onRead={(read) => void check(read)} />
        <p>Lo tiene el administrador principal. Vale solo para esta vez.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || !code}>{busy ? "Comprobando…" : "Continuar"}</button><button className="staff-button is-light" type="button" onClick={onClose}>Volver</button></div>
      </form>
    </div>
  );
}
