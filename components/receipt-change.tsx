import { useState } from "react";
import { whatsappLinks } from "@/lib/whatsapp-links";

const Chat = () => <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 20l1.4-4.1A8 8 0 1 1 8.6 19Z" /><path d="M9 9.5c0 3 2.5 5.5 5.5 5.5" /></svg>;

/** Desde la pre-factura: pedir un cambio por el WhatsApp que tenga el cliente, el normal o el de negocios. */
export default function ReceiptChange({ number }: { number: number }) {
  const [choosing, setChoosing] = useState(false);
  const { normal, business } = whatsappLinks(`Hola, quiero agregar o cambiar algo en mi apartado N.º ${number} antes de confirmarlo.`);
  const label = <><i aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M4 20l1-4L16.5 4.5a2.1 2.1 0 0 1 3 3L8 19Z" /></svg></i><span>Quiero agregar o cambiar algo</span></>;
  if (!business) return <a className="receipt-go is-quiet" href={normal} target="_blank" rel="noreferrer">{label}</a>;
  return (
    <>
      <button className="receipt-go is-quiet" type="button" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>{label}</button>
      {choosing && (
        <div className="receipt-apps">
          <strong>¿Cuál WhatsApp usas?</strong>
          <a href={normal} target="_blank" rel="noreferrer"><Chat />WhatsApp</a>
          <a className="is-business" href={business}><Chat />WhatsApp Business</a>
        </div>
      )}
    </>
  );
}
