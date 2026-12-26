"use client";

import Image from "next/image";
import type { Product } from "@/app/data/products";
import RemoveButton from "@/components/remove-button";
import type { Translate } from "@/lib/i18n";

export type Favorite = { product: Product; photo?: string; price: string; state: "" | "Reservado" | "Agotado"; waiting: boolean };

export default function FavoritesPanel({ favorites, failed, onClose, onSee, onRemove, onNotify, t }: {
  favorites: Favorite[];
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
        <div className="drawer-heading"><div><span className="eyebrow">WINKEL</span><h2 id="favorites-title">{t("Favoritos")} <span>({favorites.length})</span></h2></div><button className="close-button" type="button" autoFocus aria-label={t("Cerrar")} onClick={onClose}>×</button></div>
        {failed && <p className="cart-price-note is-error" role="alert">{t("No pudimos guardar tu aviso. Inténtalo otra vez.")}</p>}
        {favorites.length === 0 ? (
          <div className="empty-cart"><strong>{t("Todavía no tienes favoritos")}</strong><p>{t("Pulsa el corazón de un producto para guardarlo aquí.")}</p><button className="primary-button" type="button" onClick={onClose}>{t("Ir a la tienda")}</button></div>
        ) : (
          <div className="cart-items">
            {favorites.map(({ product, photo, price, state, waiting }) => (
              <div className="cart-item" key={product.id}>
                <div className={`cart-item-art ${product.color}`}>{photo ? <Image src={photo} alt="" width={61} height={61} /> : product.emoji}</div>
                <div className="cart-item-details">
                  <strong>{t(product.name)}</strong>
                  <span>{price}</span>
                  {state && <span className={`favorite-state${state === "Agotado" ? " is-out" : ""}`}>{t(state)}</span>}
                  <div className="favorite-actions">
                    <button type="button" onClick={() => onSee(product)}>{t("Ver producto")}</button>
                    {state && <button type="button" disabled={waiting} onClick={() => onNotify(product)}>{t(waiting ? "✓ Te avisaremos cuando vuelva" : "Notificarme")}</button>}
                  </div>
                </div>
                <RemoveButton label={t("Quitar {name} de favoritos", { name: t(product.name) })} onClick={() => onRemove(product.id)} />
              </div>
            ))}
          </div>
        )}
      </aside>
    </div>
  );
}
