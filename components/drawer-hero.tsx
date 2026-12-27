import Image from "next/image";
import type { ReactNode } from "react";
import type { Product } from "@/app/data/products";
import type { Translate } from "@/lib/i18n";

/** La cabecera de las ventanas de la tienda: favoritos, bolsa y menú. */
export default function DrawerHero({ id, title, count, text, onClose, autoFocus, t }: {
  id: string;
  title: string;
  count?: number;
  text?: ReactNode;
  onClose: () => void;
  autoFocus?: boolean;
  t: Translate;
}) {
  return (
    <header className="account-hero drawer-hero">
      <Image src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} />
      <button type="button" autoFocus={autoFocus} aria-label={t("Cerrar")} onClick={onClose}>
        <svg className="account-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg>
      </button>
      <h2 id={id}>{title}{count !== undefined && <span>{count}</span>}</h2>
      {text && <p>{text}</p>}
    </header>
  );
}

export type Pick = { product: Product; photo?: string; price: string };

/** Otros artículos de la tienda, para que la ventana invite a seguir mirando. */
export function DrawerPicks({ picks, onSee, t }: { picks: Pick[]; onSee: (product: Product) => void; t: Translate }) {
  if (picks.length === 0) return null;
  return (
    <section className="drawer-picks">
      <h3>{t("También te puede encantar")}</h3>
      <div>
        {picks.map(({ product, photo, price }) => (
          <button type="button" key={product.id} onClick={() => onSee(product)}>
            <span className="drawer-pick-art">{photo ? <Image src={photo} alt="" fill sizes="170px" /> : product.emoji}</span>
            <strong>{t(product.name)}</strong>
            <span>{price}</span>
          </button>
        ))}
      </div>
    </section>
  );
}
