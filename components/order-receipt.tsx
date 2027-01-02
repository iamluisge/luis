"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import ItemPhoto from "@/components/item-photo";
import ReceiptChange from "@/components/receipt-change";
import Thumb from "@/components/thumb";
import { reportBackground } from "@/lib/background-error";
import { changeText, closedOrders, mergeChanges, mergePrices, priceText, receiptTicket, type Receipt } from "@/lib/receipt";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** La pre-factura que el cliente abre desde WhatsApp o su correo; al entregarse, su factura. */
export default function OrderReceipt({ token }: { token: string }) {
  const [receipt, setReceipt] = useState<Receipt | null | "failed">();

  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return setReceipt(null);
    if (!supabase) return setReceipt("failed");
    void (async () => {
      let { data, error } = await supabase.rpc("order_receipt", { p_token: token });
      // Anulado, cancelado o eliminado: se ve igual, con el aviso de lo que pasó.
      if (!error && !data) ({ data, error } = await supabase.rpc("closed_order_receipt", { p_token: token }));
      // PGRST202: falta instalar 20270101070000_cancelled_order_notice.sql.
      if (error?.code === "PGRST202") return setReceipt(null);
      if (error) console.error("No se pudo abrir la pre-factura.", error);
      setReceipt(error ? "failed" : data as Receipt | null);
    })();
  }, [token]);

  if (!receipt || receipt === "failed") {
    return (
      <main className="receipt">
        {receipt === undefined ? <p role="status">Cargando…</p> : receipt === null
          ? <><h1>Esta pre-factura ya no está activa</h1><p>El pedido se canceló o se está cambiando. Si tienes dudas, escríbenos por WhatsApp.</p></>
          : <><h1>No se pudo abrir</h1><p>Comprueba tu conexión e inténtalo otra vez.</p><button className="staff-button" type="button" onClick={() => window.location.reload()}>Reintentar</button></>}
      </main>
    );
  }
  const ticket = receiptTicket(receipt);
  const closed = closedOrders[receipt.status];
  const ending = closed && <section className="receipt-closed" role="status"><strong>{closed.title}</strong><p>{closed.notice} Los artículos volvieron a la tienda y no tienes que pagarlo.</p></section>;
  const reserved = receipt.status === "reserved";
  const canConfirm = reserved && receipt.located !== undefined;
  const asksPlace = typeof receipt.located === "boolean" && ["confirmed", "collecting", "preparing", "packed"].includes(receipt.status);

  async function confirm(seen: Receipt) {
    setBusy(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/confirm-receipt", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ token, total: Number(seen.total) }) });
      const { result } = await response.json() as { result?: string };
      if (result === "confirmed" || result === "changed") {
        // Con el pedido finalizado cambian el estado, el saldo y la fecha de entrega.
        const { data, error } = await getSupabaseBrowserClient()!.rpc("order_receipt", { p_token: token });
        if (error) reportBackground("No se pudo volver a cargar la pre-factura.", error);
        if (data) setReceipt(data as Receipt);
        else if (result === "confirmed") setReceipt({ ...seen, status: "confirmed" });
        if (result === "changed") setErrorMessage("El total de tu pedido cambió. Revísalo otra vez y, si todo está bien, confírmalo.");
      } else {
        setErrorMessage(result === "closed" ? "Este apartado ya no está abierto. Escríbenos por WhatsApp."
          : result === "blocked" ? "Nos falta un dato tuyo para darle salida. Escríbenos por WhatsApp." : "No se pudo confirmar. Inténtalo otra vez.");
      }
    } catch (error) {
      console.error("No se pudo confirmar el pedido.", error);
      setErrorMessage("No se pudo confirmar. Comprueba tu conexión e inténtalo otra vez.");
    }
    setBusy(false);
  }

  if (receipt.invoice_number !== null) return (
    <main className="receipt is-bill">
      <Link href="/" aria-label="Winkel, inicio"><Image src="/winkel-logo.svg" alt="Winkel" width={680} height={220} priority /></Link>
      <p className="bill-store">{ticket.place}{ticket.phone && <strong>{ticket.phone}</strong>}</p>
      {ending}
      <h1>{ticket.title} {ticket.number}</h1>
      <dl className="bill-details">{[{ label: "Orden", value: `N.º ${receipt.number}` }, ...ticket.details].map(({ label, value }) => <div key={label}><dt>{label}:</dt><dd>{value}</dd></div>)}</dl>
      <table>
        <thead><tr><th>Cant.</th><th>Descripción</th><th>Importe</th></tr></thead>
        <tbody>{ticket.lines.map((line, index) => <tr key={index}><td>{line.quantity}</td><td>{line.photos?.length ? <ItemPhoto paths={line.photos} name={line.name}>{line.name}</ItemPhoto> : <strong>{line.name}</strong>}<small>{[line.options, `${line.price} c/u`].filter(Boolean).join(" · ")}</small></td><td>{line.total}</td></tr>)}</tbody>
      </table>
      <p>{ticket.units}</p>
      <dl className="bill-totals">{ticket.totals.map((line) => <div key={line.label} className={line.kind && `is-${line.kind}`}><dt>{line.label}{line.reason && <small>{line.reason}</small>}</dt><dd>{line.amount}</dd></div>)}</dl>
      {ticket.points.length > 0 && <p className="bill-note"><strong>Tus Winky puntos</strong><br />{ticket.points.join(" ")}</p>}
      {(closed ? [] : [ticket.returns, ...ticket.notes]).map((note) => <p className="bill-note" key={note}>{note}</p>)}
      {!closed && <p className="bill-store"><strong>¡Gracias por comprar en Winkel!</strong></p>}
    </main>
  );
  const changes = reserved ? [] : [...mergeChanges(receipt.changes).map(changeText), ...mergePrices(receipt.price_changes ?? []).map(priceText)];
  return (
    <main className="receipt is-ticket">
      <header>
        <div><Link href="/" aria-label="Winkel, inicio"><Image src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} priority /></Link><p>{ticket.place}{ticket.phone && <strong>{ticket.phone}</strong>}</p></div>
        <div><h1><span>{ticket.title}</span>{ticket.number}</h1>{ticket.order && <p>{ticket.order}</p>}</div>
      </header>
      {ending}
      <dl className="receipt-details">{ticket.details.map(({ label, value }) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
      {changes.length > 0 && <section className="receipt-changes"><strong>Este pedido tuvo cambios</strong><ul>{changes.map((change) => <li key={change}>{change}</li>)}</ul></section>}
      <h2>Tu compra <small>{ticket.units}</small></h2>
      <ul className="receipt-lines">{ticket.lines.map((line, index) => (
        <li key={index}>
          <Thumb photos={(line.photos ?? []).slice(0, 1).map((path) => ({ color: "", storage_path: path, sort_order: 0 }))} />
          <div>{line.photos?.length ? <ItemPhoto paths={line.photos} name={line.name}>{line.name}</ItemPhoto> : <strong>{line.name}</strong>}{line.options && <small>{line.options}</small>}</div>
          <p><strong>{line.total}</strong><small>{line.quantity} × {line.price}</small></p>
        </li>
      ))}</ul>
      <dl className="receipt-totals">{ticket.totals.map((line) => <div key={line.label} className={line.kind && `is-${line.kind}`}><dt>{line.label}{line.reason && <small>{line.reason}</small>}</dt><dd>{line.amount}</dd></div>)}</dl>
      {ticket.points.length > 0 && <div className="receipt-note is-points"><strong>Tus Winky puntos</strong>{ticket.points.map((text) => <span key={text}>{text}</span>)}</div>}
      {!closed && <p className="receipt-note is-returns">{ticket.returns}</p>}
      {ticket.notes.map((note) => <p className="receipt-note" key={note}>{note}</p>)}
      {(canConfirm || asksPlace) && (
        <section className="receipt-confirm">
          {canConfirm
            ? <><strong>¿Todo está en orden?</strong><p>Revisa los artículos, las cantidades y el total. Si todo está bien, confirma para darle salida a tu pedido.</p><button className="receipt-go" type="button" disabled={busy} onClick={() => void confirm(receipt)}><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.5 10 17.5 19.5 7" /></svg></i><span>{busy ? "Un momento…" : "Confirmar mi pedido"}<small>Todo está bien</small></span></button><ReceiptChange number={receipt.number} /><small>Si te falta algo o algo no está bien, no confirmes todavía: escríbenos y te enviamos la cuenta otra vez.</small></>
            : <>{receipt.status === "confirmed" && <strong role="status">✓ ¡Gracias! Tu pedido está confirmado.</strong>}<p>{receipt.located ? "Ya tenemos tu ubicación. Envía otra solo si vas a recibirlo en otro lugar." : "Ahora envíanos la ubicación donde lo vas a recibir, para que el delivery llegue más rápido."}</p><Link className={`receipt-go${receipt.located ? " is-quiet" : ""}`} href={`/ubicacion/${token}`}><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 21s7-6.2 7-11.3a7 7 0 1 0-14 0C5 14.8 12 21 12 21Z" /><circle cx="12" cy="9.7" r="2.4" /></svg></i><span>{receipt.located ? "Cambiar mi ubicación" : "Enviar mi ubicación"}</span></Link></>}
          {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        </section>
      )}
    </main>
  );
}
