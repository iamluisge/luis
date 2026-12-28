import { formatPhone } from "@/lib/dominican-republic";
import type { Delivery } from "@/lib/deliveries";

/** Abre el WhatsApp del delivery en el chat del cliente, con el saludo ya escrito para que solo lo complete. */
export default function WriteCustomer({ delivery }: { delivery: Pick<Delivery, "customer" | "number" | "phone"> }) {
  if (!delivery.phone) return null;
  const text = `Hola, ${delivery.customer.split(" ")[0]}. Le escribe el delivery de Winkel por su pedido N.º ${delivery.number}. `;
  return (
    <a className="staff-button is-whatsapp" href={`https://wa.me/1${delivery.phone}?text=${encodeURIComponent(text)}`} target="_blank" rel="noreferrer" aria-label={`Escribir por WhatsApp a ${delivery.customer}: ${formatPhone(delivery.phone)}`}>
      <svg viewBox="0 0 24 24" width="21" height="21" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M3.5 20.5l1.3-4.3a8.7 8.7 0 1 1 3.2 3.1l-4.5 1.2ZM8.7 8.5c0 3.7 3 6.8 6.8 6.8l1-1.9-2.3-1.2-1 1c-1.3-.5-2-1.3-2.5-2.4l1-1-1-2.3-2 1Z" /></svg>
      Escribir por WhatsApp
    </a>
  );
}
