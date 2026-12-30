"use client";

import BankAccounts from "@/components/bank-accounts";
import { AddressFields, type AddressForm } from "@/components/customer-fields";
import type { Translate } from "@/lib/i18n";
import { uploadNewVoucher } from "@/lib/payments";

export type DeliveryForm = {
  method: "" | "delivery" | "agency";
  payment: "" | "cash" | "transfer" | "mixed";
  transfer: string;
  voucher: File | null;
  other: boolean;
  address: AddressForm;
  duration: "" | "temporary" | "permanent";
  note: string;
};
export const emptyDelivery: DeliveryForm = { method: "", payment: "", transfer: "", voucher: null, other: false, address: { province: "", municipality: "", sector: "", address: "" }, duration: "", note: "" };

export function deliveryData({ other, address, duration }: DeliveryForm) {
  return other ? { ...address, permanent: duration === "permanent" } : null;
}

/** Por agencia se paga antes: sube el comprobante. Por delivery se paga al recibir. */
export async function checkoutData({ method, payment, transfer, voucher }: DeliveryForm, due: number) {
  // Los abonos ya lo cubren todo: no queda nada que pagar.
  if (due === 0) return { method, payment: method === "agency" ? "transfer" : "cash" };
  if (method !== "agency") return { method, payment, transfer: payment === "mixed" ? Number(transfer) : null };
  if (!voucher) throw new Error("Agrega la foto del comprobante de la transferencia.");
  return { method, payment: "transfer", voucher: await uploadNewVoucher(voucher, due) };
}

export function VoucherField({ onChange, t }: { onChange: (voucher: File | null) => void; t: Translate }) {
  return <label>{t("Foto del comprobante de la transferencia")}<input required type="file" accept="image/*" onChange={(event) => onChange(event.target.files?.[0] ?? null)} /></label>;
}

const payments = [
  { id: "cash", name: "Efectivo", text: "Pagas todo al recibir." },
  { id: "transfer", name: "Depósito o transferencia", text: "Transfieres el total y muestras el comprobante al recibir." },
  { id: "mixed", name: "Mixto", text: "Una parte por transferencia y el resto en efectivo al recibir." },
] as const;

export default function DeliveryFields({ savedAddress, total, formatPrice, value, onChange, t }: { savedAddress?: string; total: number; formatPrice: (amount: number) => string; value: DeliveryForm; onChange: (value: DeliveryForm) => void; t: Translate }) {
  const set = (change: Partial<DeliveryForm>) => onChange({ ...value, ...change });
  const agency = value.method === "agency";
  const transfer = Number(value.transfer);
  return (
    <>
      <fieldset className="order-duration">
        <legend>{t("¿Cómo quieres recibirlo?")}</legend>
        <label className="order-check is-option is-delivery"><input required type="radio" name="delivery-method" checked={value.method === "delivery"} onChange={() => set({ method: "delivery", voucher: null })} /><span><strong>{t("Delivery")}</strong>{t("Te lo llevamos y pagas al recibir.")}</span></label>
        <label className="order-check is-option is-agency"><input required type="radio" name="delivery-method" checked={agency} onChange={() => set({ method: "agency" })} /><span><strong>{t("Envío por agencia")}</strong>{t("Pagas antes por transferencia y lo enviamos por una agencia de transporte.")}</span></label>
      </fieldset>
      {savedAddress && !value.other && <p className="cart-address is-place">{t("Entrega en:")} <strong>{savedAddress}</strong></p>}
      <label className="order-check"><input type="checkbox" checked={value.other} onChange={(event) => set({ other: event.target.checked })} />{t("Recibir en otra dirección")}</label>
      {value.other && (
        <>
          <AddressFields value={value.address} onChange={(change) => set({ address: { ...value.address, ...change } })} t={t} />
          <fieldset className="order-duration">
            <legend>{t("¿Por cuánto tiempo?")}</legend>
            <label className="order-check is-option is-temporary"><input required type="radio" name="address-duration" checked={value.duration === "temporary"} onChange={() => set({ duration: "temporary" })} /><span><strong>{t("Temporal")}</strong>{t("Solo para este pedido. Después vuelve tu dirección de siempre.")}</span></label>
            <label className="order-check is-option is-permanent"><input required type="radio" name="address-duration" checked={value.duration === "permanent"} onChange={() => set({ duration: "permanent" })} /><span><strong>{t("Permanente")}</strong>{t("Será tu dirección desde ahora.")}</span></label>
          </fieldset>
        </>
      )}
      {total === 0 && <p className="cart-address"><strong>{t("Tu abono cubre todo el pedido.")}</strong></p>}
      {total > 0 && value.method === "delivery" && (
        <fieldset className="order-duration">
          <legend>{t("Forma de pago")}</legend>
          {payments.map((payment) => (
            <label className={`order-check is-option is-${payment.id}`} key={payment.id}><input required type="radio" name="payment-method" checked={value.payment === payment.id} onChange={() => set({ payment: payment.id })} /><span><strong>{t(payment.name)}</strong>{t(payment.text)}</span></label>
          ))}
        </fieldset>
      )}
      {total > 0 && value.method === "delivery" && value.payment === "mixed" && (
        <>
          <label>{t("¿Cuánto pagarás por transferencia?")}<input required type="number" inputMode="decimal" min={1} max={total - 1} step="0.01" value={value.transfer} onChange={(event) => set({ transfer: event.target.value })} /></label>
          {transfer > 0 && transfer < total && <p className="cart-address">{t("En efectivo al recibir:")} <strong>{formatPrice(total - transfer)}</strong></p>}
        </>
      )}
      {total > 0 && (agency || (value.method === "delivery" && (value.payment === "transfer" || (value.payment === "mixed" && transfer > 0 && transfer < total)))) && (
        <BankAccounts amount={formatPrice(!agency && value.payment === "mixed" ? transfer : total)} t={t} />
      )}
      {agency && total > 0 && (
        <>
          <VoucherField onChange={(voucher) => set({ voucher })} t={t} />
          <p className="cart-address">{t("Revisaremos tu pago. Cuando lo confirmemos, tu pedido pasará a preparación.")}</p>
        </>
      )}
      <label>{t(agency ? "Agencia que prefieres y nota (opcional)" : "Nota para la entrega (opcional)")}<textarea value={value.note} maxLength={500} onChange={(event) => set({ note: event.target.value })} rows={2} /></label>
    </>
  );
}
