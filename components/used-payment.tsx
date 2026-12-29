import type { Translate } from "@/lib/i18n";
import { usedVoucher } from "@/lib/payments";

const store = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";

/** El comprobante ya se había usado en otro pago: se dice claro, y con un toque se le escribe a una vendedora. */
export default function UsedPayment({ order, t }: { order?: number; t: Translate }) {
  const text = `Hola, la página no me deja enviar el comprobante de mi pago${order ? ` del pedido N.º ${order}` : ""} porque dice que ya fue confirmado. ¿Me ayudan a revisarlo?`;
  return (
    <div className="used-payment" role="alert">
      <strong>🚫 {t("Este pago ya fue utilizado")}</strong>
      <p>{t(usedVoucher)}</p>
      <p>{t("Para cualquier información, o si crees que es un error, comunícate con una vendedora por WhatsApp.")}</p>
      <a className="staff-button is-whatsapp" href={`https://wa.me/${store}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer">{t("Escribirle a una vendedora por WhatsApp")}</a>
    </div>
  );
}
