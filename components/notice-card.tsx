import type { ReactNode } from "react";

const icons = {
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.5 2",
  route: "M6 21a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM18 7a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM8 19h7a3.5 3.5 0 0 0 0-7H9a3.5 3.5 0 0 1 0-7h7",
  heart: "M12 20s-7.5-4.6-7.5-10.2A4.3 4.3 0 0 1 12 7.2a4.3 4.3 0 0 1 7.5 2.6C19.5 15.4 12 20 12 20Z",
  back: "M9 7 4 12l5 5M4 12h10a6 6 0 0 1 6 6",
};

/** Un cuadro de «Clientes por avisar». El color sale solo por su puesto: rojo, azul, rojo, azul… Sin contenido queda la franja sola. */
export default function NoticeCard({ icon, title, lead, count, className = "", children }: { icon: keyof typeof icons; title: string; lead: string; count?: number; className?: string; children?: ReactNode }) {
  return (
    <section className={`trip-card notice-card${count === 0 ? " is-empty" : ""}`}>
      <header>
        <span className="notice-icon" aria-hidden="true"><svg viewBox="0 0 24 24"><path d={icons[icon]} /></svg></span>
        <div><h2>{title}</h2><p>{lead}</p></div>
        {count !== undefined && <span className="notice-count"><strong>{count}</strong><small>{count === 1 ? "cliente" : "clientes"}</small></span>}
      </header>
      {children && <div className={`trip-body notice-body ${className}`}>{children}</div>}
    </section>
  );
}
