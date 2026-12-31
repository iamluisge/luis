"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { NumberBarcode } from "@/components/barcode";
import { BarcodeLabel, PrintJob } from "@/components/print";
import { reportBackground } from "@/lib/background-error";
import { masterCodeMissing } from "@/lib/master-code";
import { invoiceName, money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Use = { id: number; user_name: string | null; action: "pack" | "shipping" | "reprint"; order_number: number | null; worked: boolean; detail: string | null; created_at: string };
type Revoked = { id: number; order_number: number; invoice_number: number; result: "packed" | "voided" | "cancelled"; reason: string; cash: number; settlement_number: number | null; created_at: string };
const results: Record<Revoked["result"], string> = { packed: "Volvió a Empacado", voided: "Anulado", cancelled: "Cancelado" };
const actions: Record<Use["action"], string> = { pack: "Empacar sin pasar los artículos", shipping: "Cambiar el costo de envío", reprint: "Reimprimir hojas de embalaje" };

export default function AdminMasterCode() {
  const { isOwner, role } = useStaff();
  const isAdmin = role === "admin";
  const [secret, setSecret] = useState<{ code: string; changed_at: string; uses: Use[]; revoked: Revoked[] } | null>(null);
  const [shown, setShown] = useState(false);
  const [printing, setPrinting] = useState(false);
  const [changing, setChanging] = useState(false);
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("owner_master_code");
    if (error) {
      reportBackground("No se pudo cargar el código máster.", error);
      return setErrorMessage(error.code === "PGRST202" ? masterCodeMissing : "No se pudo cargar el código máster. Recarga la página.");
    }
    setSecret(data as typeof secret);
  }, []);
  useEffect(() => { if (isAdmin) void load(); }, [isAdmin, load]);
  if (!isAdmin) return <p>Solo la administración puede ver el código máster.</p>;

  async function change(next: string | null) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("owner_change_master_code", { p_code: next });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el código.", error);
      return setErrorMessage("No se pudo cambiar el código. Inténtalo otra vez.");
    }
    setChanging(false);
    setCode("");
    setShown(true);
    setNotice("Código cambiado. El anterior ya no sirve.");
    await load();
  }

  return (
    <>
      <div className="staff-heading"><h1>Código máster</h1></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!secret && !errorMessage && <p>Cargando…</p>}
      {secret && (
        <>
          <section className="staff-card">
            <p>Autoriza algo una sola vez, en un solo pedido. Para repetirlo, hay que ponerlo de nuevo: escrito, con el lector de barras o con la cámara.</p>
            <ul>
              <li><strong>Empacadora:</strong> empacar un pedido sin pasar todos los artículos por el lector.</li>
              <li><strong>Vendedora:</strong> cambiar el costo de envío de un apartado.</li>
            </ul>
            <p className="master-code"><strong>{shown ? secret.code : "•".repeat(secret.code.length)}</strong><button className="staff-button is-light" type="button" onClick={() => setShown(!shown)}>{shown ? "Ocultar" : "Mostrar"}</button></p>
            {shown && <div className="master-bars"><NumberBarcode code={secret.code} label="Código máster en barras" /><button className="staff-button is-light" type="button" onClick={() => setPrinting(true)}>Imprimir tarjeta</button></div>}
            <p><small>{isOwner ? <>Solo lo ven los administradores. Puesto el {shortDate(secret.changed_at)}. Quien tenga la tarjeta puede autorizar: guárdala tú. Si la prestas, se pierde o dictas el número, cambia el código y la tarjeta vieja deja de servir.</> : <>Solo lo ven los administradores. Puesto el {shortDate(secret.changed_at)}. Quien tenga la tarjeta puede autorizar: no la prestes. Si se pierde, avísale al administrador principal para que cambie el código.</>}</small></p>
            {notice && <p role="status"><strong>{notice}</strong></p>}
            {changing ? (
              <form className="payment-credit-form" onSubmit={(event: FormEvent) => { event.preventDefault(); void change(code); }}>
                <label className="staff-field">Código nuevo, de 6 a 10 números<input autoFocus required inputMode="numeric" autoComplete="off" pattern="[0-9]{6,10}" title="De 6 a 10 números" maxLength={10} value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} /></label>
                <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Guardar</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => void change(null)}>Uno al azar</button><button className="staff-button is-light" type="button" onClick={() => setChanging(false)}>Volver</button></div>
              </form>
            ) : isOwner && <button className="staff-button" type="button" onClick={() => { setNotice(""); setChanging(true); }}>Cambiar código</button>}
          </section>
          <section className="staff-card">
            <h2>Quién lo ha usado</h2>
            {secret.uses.length === 0 ? <p>Todavía nadie.</p> : (
              <ul className="staff-list">
                {secret.uses.map((use) => <li key={use.id}><span><strong>{use.user_name || "Sin nombre"}</strong> · {actions[use.action]}{use.order_number && ` · Pedido N.º ${use.order_number}`}<br /><small>{shortDate(use.created_at)}{use.detail && ` · ${use.detail}`}</small></span><span className={`staff-pill${use.worked ? " is-done" : " is-out"}`}>{use.worked ? "Autorizado" : "Código equivocado"}</span></li>)}
              </ul>
            )}
          </section>
          {printing && <PrintJob kind="barcode" onDone={() => setPrinting(false)}><BarcodeLabel name="WINKEL" option="Autorización"><NumberBarcode code={secret.code} label="Código máster en barras" /></BarcodeLabel></PrintJob>}
          {secret.revoked.length > 0 && (
            <section className="staff-card">
              <h2>Facturas revocadas</h2>
              <ul className="staff-list">
                {secret.revoked.map((past) => <li key={past.id}><span><strong>{invoiceName(past.invoice_number)}</strong> · Pedido N.º {past.order_number} · {past.reason}<br /><small>{shortDate(past.created_at)}{Number(past.cash) > 0 && ` · se habían cobrado ${money(Number(past.cash))}`}{past.settlement_number && ` · cuadre N.º ${past.settlement_number}`}</small></span><span className="staff-pill">{results[past.result]}</span></li>)}
              </ul>
            </section>
          )}
        </>
      )}
    </>
  );
}
