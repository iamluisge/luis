"use client";

import Image from "next/image";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import BankAccounts from "@/components/bank-accounts";
import { reactivationDeposit } from "@/components/code-cancelled";
import DangerSign from "@/components/danger-sign";
import { VoucherField } from "@/components/delivery-fields";
import UsedPayment from "@/components/used-payment";
import type { Translate } from "@/lib/i18n";
import { soundAlarm } from "@/lib/alarm";
import { playNotice } from "@/lib/notice-sound";
import { money } from "@/lib/orders";
import { RepeatedReceipt, uploadNewVoucher, usedVoucher } from "@/lib/payments";
import { getSupabaseBrowserClient, signOutOfDevice } from "@/lib/supabase-browser";

type Notice = { status: "active" | "cancelled" | "permanent"; /** La tienda dejó sin efecto la cancelación: no hubo depósito. */ revoked?: boolean; name: string; code: string; deposit: "submitted" | "approved" | "rejected" | null; reason: string | null };

const reasons = [
  { text: "Pedidos no recibidos", icon: "M4 8l8-4 8 4v8l-8 4-8-4ZM4 8l8 4 8-4M12 12v8" },
  { text: "Reservas perdidas", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.500 2" },
  { text: "Compromisos incumplidos", icon: "M7 3h10v18l-5-3-5 3ZM10 8l4 4M14 8l-4 4" },
];

/** Con el código cancelado la tienda no se ve: solo este cuadro, que no se cierra. Se reactiva o se sale de la cuenta. */
export default function CancelledGate({ onEnter, t }: { onEnter: () => void; t: Translate }) {
  const [notice, setNotice] = useState<Notice | null>(null);
  const [paying, setPaying] = useState(false);
  const [voucher, setVoucher] = useState<File | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const activated = notice?.status === "active";
  const title = useRef<HTMLHeadingElement>(null);

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("my_code_notice");
    if (error) return console.error("No se pudo consultar el código del cliente.", error);
    if (data) setNotice(data as Notice);
  }, []);
  // Mientras espera, se entera solo de que confirmaron su pago.
  useEffect(() => {
    void load();
    const look = () => { if (document.visibilityState === "visible") void load(); };
    const timer = window.setInterval(look, 10_000);
    document.addEventListener("visibilitychange", look);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", look); };
  }, [load]);

  useEffect(() => soundAlarm(), []);
  useEffect(() => { if (activated) playNotice(); }, [activated]);
  useEffect(() => title.current?.focus(), [paying, activated]);

  async function send(event: FormEvent) {
    event.preventDefault();
    if (!voucher || busy) return;
    setBusy(true);
    setErrorMessage("");
    try {
      const { error } = await getSupabaseBrowserClient()!.rpc("submit_code_deposit", { p_voucher: await uploadNewVoucher(voucher, reactivationDeposit) });
      // Ya lo había mandado, desde aquí o por medio de la tienda.
      if (error && !error.message.includes("WRONG_STATUS")) throw error;
      setPaying(false);
      setVoucher(null);
      await load();
    } catch (error) {
      console.error("No se pudo enviar el depósito para activar el código.", error);
      setErrorMessage(error instanceof RepeatedReceipt || (error as { message?: string })?.message?.includes("VOUCHER_USED") ? usedVoucher : "No se pudo enviar el pago. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  async function leave() {
    setBusy(true);
    try {
      await signOutOfDevice(getSupabaseBrowserClient()!, notice?.name ?? "");
      window.location.replace("/");
    } catch (error) {
      console.error("No se pudo cerrar la sesión del código cancelado.", error);
      setErrorMessage("No se pudo cerrar la sesión. Inténtalo otra vez.");
      setBusy(false);
    }
  }

  const waiting = notice?.deposit === "submitted";
  const exit = <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void leave()}>{t("Salir de la cuenta")}</button>;
  return (
    <main className={`code-gate${activated ? " is-active" : ""}`}>
      <Image src="/winkel-logo.svg" alt="winkel" width={680} height={220} priority />
      <section role="alertdialog" aria-modal="true" aria-labelledby="code-gate-title">
        <header>
          {activated
            ? <span className="code-gate-check" aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M5 12.500l4.500 4.500L19 7.500" /></svg></span>
            : <span className="code-gate-siren"><DangerSign /></span>}
          <h1 id="code-gate-title" ref={title} tabIndex={-1}>{t(activated ? "¡Tu código está activo otra vez!" : "¡ALERTA!")}</h1>
          {!activated && <p>{t("Tu código de cliente fue cancelado")}</p>}
          {notice && <strong>{notice.name} · {notice.code}</strong>}
        </header>
        <div>
          {activated && notice.revoked ? <>
            <p>{t("Revisamos tu caso y dejamos sin efecto la cancelación. Ya puedes comprar con normalidad.")}</p>
            <button className="staff-button" type="button" onClick={onEnter}>{t("Ir de compras")}</button>
          </> : activated ? <>
            <p>{t("Confirmamos tu depósito. Ya puedes comprar y hacer apartados. ¡Gracias por cumplir!")}</p>
            <p>{t("Cuida tu código: si otro pedido no se recibe, se cancelará para siempre y el depósito no se devuelve.")}</p>
            <button className="staff-button" type="button" onClick={onEnter}>{t("Ir de compras")}</button>
          </> : paying ? (
            <form className="order-form" onSubmit={(event) => void send(event)}>
              <h2>{t("Reactivar el código")}</h2>
              <p>{t("Deposita o transfiere RD{amount} a una de estas cuentas y sube la foto del comprobante. Cuando confirmemos el pago, tu código se activa.", { amount: `$${reactivationDeposit}` })}</p>
              <BankAccounts amount={money(reactivationDeposit)} t={t} />
              <VoucherField onChange={setVoucher} t={t} />
              <p>{t("Cuida tu código: si otro pedido no se recibe, se cancelará para siempre y el depósito no se devuelve.")}</p>
              {errorMessage === usedVoucher ? <UsedPayment t={t} /> : errorMessage && <p className="cart-price-note is-error" role="alert">{t(errorMessage)}</p>}
              <button className="staff-button" type="submit" disabled={busy || !voucher}>{t(busy ? "Enviando…" : "Enviar el depósito")}</button>
              <button className="staff-button is-light" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setVoucher(null); setPaying(false); }}>{t("Volver")}</button>
              {exit}
            </form>
          ) : <>
            {/* Lo mismo que se le manda por WhatsApp: tell_customer_about_code, en la base de datos. */}
            <ul>{reasons.map(({ text, icon }) => <li key={text}><svg viewBox="0 0 24 24" aria-hidden="true"><path d={icon} /></svg>{t(text)}</li>)}</ul>
            {notice?.status === "permanent" ? <p><strong>{t("Tu código ya se había reactivado antes, por eso esta cancelación es definitiva y no se puede reactivar.")}</strong></p>
              : waiting ? <p className="code-gate-wait" role="status"><strong>⏳ {t("Recibimos tu depósito y lo estamos revisando.")}</strong>{t("En cuanto confirmemos el pago, tu código se activa y podrás entrar a la tienda.")}</p>
              : <>
                {notice?.deposit === "rejected" && <p className="cart-price-note is-error" role="alert"><strong>{t("No pudimos confirmar tu depósito.")}</strong> {notice.reason && <>{t("Motivo:")} {notice.reason}. </>}{t("Sube un comprobante nuevo.")}</p>}
                <p className="code-gate-price">{t("Para volver a comprar, reactiva tu código con un depósito de")} <strong>RD&#36;{reactivationDeposit}</strong></p>
              </>}
            {errorMessage && <p className="cart-price-note is-error" role="alert">{t(errorMessage)}</p>}
            {notice?.status === "cancelled" && !waiting && <button className="staff-button" type="button" disabled={busy} onClick={() => { setErrorMessage(""); setPaying(true); }}>{t("Reactivar el código")}</button>}
            {exit}
          </>}
        </div>
      </section>
    </main>
  );
}
