import Link from "next/link";
import type { ReactNode } from "react";

const face: ReactNode = (
  <>
    <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 11a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM3 20c0-4 3-6 7-6 1 0 1.9.1 2.7.4M14 21l.6-2.8 4.9-4.3a1.5 1.5 0 0 1 2.1 2.1L16.8 20.4Z" /></svg>
    <span>Datos por completar</span>
    <svg className="complete-data-arrow" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>
  </>
);

/** Lleva derecho a la ficha de ese cliente. En la pantalla de clientes la abre ahí mismo. */
export default function CompleteData({ customerId, name, onOpen }: { customerId: string; name: string; onOpen?: () => void }) {
  const label = `Completar los datos de ${name}`;
  return onOpen
    ? <button className="complete-data" type="button" title={label} onClick={onOpen}>{face}</button>
    : <Link className="complete-data" href={`/admin/clientes?completar=${customerId}`} title={label}>{face}</Link>;
}
