import type { ReactNode } from "react";

const signs = {
  /** La copa rota de lo frágil. */
  fragile: "M7 3h10l-.6 5.2a4.5 4.5 0 0 1-8.8 0L7 3ZM12 12.200V20M8.5 21h7M13 3l-1.8 2.6 2.3 1.5-1.5 2.3",
  /** El triángulo de peligro. */
  danger: "M12 3.5 22 20.500H2L12 3.500ZM12 10v4.500M12 17.500v.1",
};

/** Lo que no se puede pasar por alto: rojo vivo y con su signo. */
export default function DangerNote({ sign = "danger", children }: { sign?: keyof typeof signs; children: ReactNode }) {
  return (
    <div className="danger-note" role="note">
      <i aria-hidden="true"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.1" strokeLinecap="round" strokeLinejoin="round"><path d={signs[sign]} /></svg></i>
      <div>{children}</div>
    </div>
  );
}
