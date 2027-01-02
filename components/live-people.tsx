import Link from "next/link";
import type { ReactNode } from "react";
import { pesos } from "@/lib/orders";
import type { StorePart } from "@/lib/use-store-here";

export type Person = { id: string; name: string | null; customer: string | null; code: string | null; doing: StorePart; device: "phone" | "computer" | "app"; since: string; units: number | null; total: number | null };

export const parts: Record<StorePart, string> = {
  home: "En el inicio", shop: "Viendo mercancía", search: "Buscando un artículo", product: "Viendo un producto",
  favorites: "En sus favoritos", cart: "En su carrito", account: "En su cuenta", register: "Entrando o registrándose",
};
export const devices = { phone: "Teléfono", computer: "Computadora", app: "Aplicación" };
export const whole = (amount: number) => pesos(Number(amount), 0);
const initials = (name: string) => name.split(/\s+/).map((word) => word.match(/\p{L}/u)?.[0]).filter(Boolean).slice(0, 2).join("").toUpperCase() || "?";
function spent(since: string, now: string) {
  const minutes = Math.floor((Date.parse(now) - Date.parse(since)) / 60_000);
  return minutes < 1 ? "Acaba de entrar" : minutes < 60 ? `Hace ${minutes} min` : `Hace ${Math.floor(minutes / 60)} h ${minutes % 60} min`;
}

/** Una persona de «En vivo». Tocar su nombre abre su ficha. Sin "children", es alguien que está en la página ahora. */
export function PersonRow({ person, now, side, pick, children }: { person: Partial<Person> & Pick<Person, "name" | "customer" | "code">; now: string; side?: ReactNode; /** Para elegirla: va en lugar de sus iniciales. */ pick?: ReactNode; children?: ReactNode }) {
  const holding = !children && Number(person.units) > 0;
  return (
    <li data-tone={holding ? "amber" : person.name ? "green" : "gray"}>
      {pick ?? <i className="att-face" aria-hidden="true">{person.name ? initials(person.name) : "?"}</i>}
      <div>
        {person.name
          ? <strong translate="no">{person.customer ? <Link href={`/admin/clientes?completar=${person.customer}`}>{person.name}</Link> : person.name}{person.code && <em>{person.code}</em>}</strong>
          : <strong>Visitante sin cuenta</strong>}
        {children ?? <>
          {person.doing && <span>{parts[person.doing]}</span>}
          {holding && <b>{`Tiene apartado: ${person.units} ${person.units === 1 ? "unidad" : "unidades"} · ${whole(person.total ?? 0)}`}</b>}
        </>}
      </div>
      <p>{side ?? <><span>{spent(person.since!, now)}</span><span>{devices[person.device!]}</span></>}</p>
    </li>
  );
}
