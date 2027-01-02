"use client";

import Image from "next/image";
import type { Product } from "@/app/data/products";
import DrawerHero, { DrawerPicks, type Pick } from "@/components/drawer-hero";
import RemoveButton from "@/components/remove-button";
import type { Translate } from "@/lib/i18n";
import ProblemReport from "@/components/problem-report";

export type Favorite = { product: Product; photo?: string; price: string; state: "" | "Reservado" | "Agotado"; waiting: boolean };

export default function FavoritesPanel({ favorites, picks, failed, onClose, onSee, onRemove, onNotify, t }: {
  favorites: Favorite[];
  picks: Pick[];
  failed: boolean;
  onClose: () => void;
  onSee: (product: Product) => void;
  onRemove: (productId: string) => void;
  onNotify: (product: Product) => void;
  t: Translate;
}) {
  return (
    <div className="drawer-backdrop">
      <button className="backdrop-dismiss" type="button" aria-label={t("Cerrar")} onClick={onClose} />
      <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="favorites-title">
        <DrawerHero id="favorites-title" title={t("Favoritos")} count={favorites.length} text={favorites.length > 0 ? t("Lo que te enamoró, guardado para ti.") : undefined} onClose={onClose} autoFocus t={t} />
        <div className="drawer-body">
        {failed && <p className="cart-price-note is-error" role="alert">{t("No pudimos guardar tu aviso. Inténtalo otra vez.")}</p>}
        {favorites.length === 0 ? (
          <div className="empty-cart"><strong>{t("Todavía no tienes favoritos")}</strong><p>{t("Pulsa el corazón de un producto para guardarlo aquí.")}</p><button className="primary-button" type="button" onClick={onClose}>{t("Ir a la tienda")}</button></div>
        ) : (
          <div className="cart-items">
            {favorites.map(({ product, photo, price, state, waiting }) => (
              <div className="cart-item" key={product.id}>
                <div className={`cart-item-art ${product.color}`}>{photo ? <Image src={photo} alt="" width={240} height={280} /> : product.emoji}</div>
                <div className="cart-item-details">
                  <strong>{t(product.name)}</strong>
                  <span className="favorite-price">{price}</span>
                  {state && <span className={`favorite-state${state === "Agotado" ? " is-out" : ""}`}>{t(state)}</span>}
                  <div className="favorite-actions">
                    <button type="button" onClick={() => onSee(product)}>{t("Ver producto")}</button>
                    {state && <button type="button" disabled={waiting} onClick={() => onNotify(product)}>{t(waiting ? "✓ Te avisaremos cuando vuelva" : state === "Agotado" ? "Agregar a mi lista de deseos" : "Notificarme")}</button>}
                  </div>
                </div>
                <RemoveButton label={t("Quitar {name} de favoritos", { name: t(product.name) })} onClick={() => onRemove(product.id)} />
              </div>
            ))}
          </div>
        )}
        <DrawerPicks picks={picks} onSee={onSee} t={t} />
        <ProblemReport t={t} />
        </div>
      </aside>
    </div>
  );
}
