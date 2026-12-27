"use client";

import Image from "next/image";
import { useEffect, useRef, useState } from "react";
import type { Category, Product } from "@/app/data/products";
import DrawerHero, { type Pick } from "@/components/drawer-hero";
import type { Translate } from "@/lib/i18n";
import { navSections, storeSections, type StoreSection } from "@/lib/store-sections";

type Props = {
  products: Product[];
  active: StoreSection;
  onChoose: (section: StoreSection, category?: Category) => void;
  pickOf: (product: Product) => Pick;
  onSee: (product: Product) => void;
  mobileOpen: boolean;
  onOpenMobile: () => void;
  onCloseMobile: () => void;
  t: Translate;
};

const Arrow = () => <svg className="account-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>;

export default function StoreMenu({ products, active, onChoose, pickOf, onSee, mobileOpen, onOpenMobile, onCloseMobile, t }: Props) {
  const [opened, setOpened] = useState<StoreSection | null>(null);
  const [expanded, setExpanded] = useState("");
  const timer = useRef<number | undefined>(undefined);

  // Una pausa corta: pasar el ratón por encima no debe abrir y cerrar paneles.
  function plan(section: StoreSection | null) {
    window.clearTimeout(timer.current);
    timer.current = window.setTimeout(() => setOpened(section), section && opened ? 60 : 180);
  }
  useEffect(() => () => window.clearTimeout(timer.current), []);

  useEffect(() => {
    if (!mobileOpen) return;
    const overflow = document.body.style.overflow;
    document.body.style.overflow = "hidden";
    const close = (event: KeyboardEvent) => { if (event.key === "Escape") onCloseMobile(); };
    window.addEventListener("keydown", close);
    return () => { document.body.style.overflow = overflow; window.removeEventListener("keydown", close); };
  }, [mobileOpen, onCloseMobile]);

  function choose(section: StoreSection, category?: Category) {
    window.clearTimeout(timer.current);
    setOpened(null);
    onCloseMobile();
    onChoose(section, category);
  }

  const featured = opened ? products.filter(opened.includes).slice(0, 3).map(pickOf) : [];

  return (
    <>
    <div
      className="store-menu"
      onPointerLeave={() => plan(null)}
      onKeyDown={(event) => { if (event.key === "Escape") setOpened(null); }}
      onBlur={(event) => { if (!event.currentTarget.contains(event.relatedTarget)) setOpened(null); }}
    >
      <nav className="store-nav" aria-label={t("Categorías")}>
        <button className="store-nav-all" type="button" aria-haspopup="dialog" onPointerEnter={() => plan(null)} onClick={() => { setOpened(null); onOpenMobile(); }}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h18M3 12h18M3 18h18" /></svg>
          {t("Categorías")}
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
        </button>
        {navSections.map((section) => (
          <button
            key={section.name}
            className={`${section.name === "Ofertas" ? "store-nav-offers" : ""}${opened === section ? " is-open" : ""}`}
            type="button"
            aria-pressed={active === section}
            onPointerEnter={(event) => { if (event.pointerType === "mouse") plan(section.name === "Todo" ? null : section); }}
            onKeyDown={(event) => { if (event.key === "ArrowDown" && section.name !== "Todo") { event.preventDefault(); setOpened(section); } }}
            onClick={() => choose(section)}
          >
            {section.name === "Ofertas" && <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3h8v8l-9.500 9.500a2 2 0 0 1-2.800 0l-5.200-5.200a2 2 0 0 1 0-2.800L12 3Z" /><circle cx="16" cy="7.500" r="1.200" /></svg>}
            {t(section.name === "Todo" ? "Inicio" : section.name)}
          </button>
        ))}
      </nav>

      {opened && (
        <div className="mega-menu" onPointerEnter={() => window.clearTimeout(timer.current)}>
          <div className="mega-inner" key={opened.name}>
            <div className="mega-title">
              <span>{t("Colección")}</span>
              <h2>{t(opened.name)}</h2>
              <button type="button" onClick={() => choose(opened)}>{t("Ver todo")} <Arrow /></button>
            </div>
            {opened.categories.length > 1 && (
              <ul className="mega-links">
                {opened.categories.map((category) => <li key={category}><button type="button" onClick={() => choose(opened, category)}>{t(category)}</button></li>)}
              </ul>
            )}
            <div className="mega-products">
              {featured.map(({ product, photo, price }) => (
                <button type="button" key={product.id} onClick={() => { setOpened(null); onSee(product); }}>
                  <span className="mega-art">{photo ? <Image src={photo} alt="" fill sizes="240px" /> : product.emoji}</span>
                  <strong>{t(product.name)}</strong>
                  <span>{price}</span>
                </button>
              ))}
              {featured.length === 0 && (
                <div className="mega-soon">
                  <Image src="/winkel-logo-blanco.svg" alt="" width={680} height={220} />
                  <p>{t("Muy pronto, piezas nuevas para ti")}</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}

    </div>
      {mobileOpen && (
        <div className="drawer-backdrop is-left">
          <button className="backdrop-dismiss" type="button" aria-label={t("Cerrar")} onClick={onCloseMobile} />
          <aside className="cart-drawer menu-drawer" role="dialog" aria-modal="true" aria-labelledby="menu-title">
            <DrawerHero id="menu-title" title={t("Descubre")} text={t("Elige qué quieres ver hoy.")} onClose={onCloseMobile} autoFocus t={t} />
            <ul className="menu-sections">
              {storeSections.map((section) => {
                const isExpanded = expanded === section.name;
                return (
                  <li key={section.name} className={section.name === "Ofertas" ? "is-offers" : undefined}>
                    <div>
                      <button type="button" aria-pressed={active === section} onClick={() => choose(section)}>{t(section.name)}</button>
                      {section.categories.length > 1 && (
                        <button className="menu-expand" type="button" aria-expanded={isExpanded} aria-label={t("Ver categorías de {name}", { name: t(section.name) })} onClick={() => setExpanded(isExpanded ? "" : section.name)}>
                          <svg className="account-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="m6 9 6 6 6-6" /></svg>
                        </button>
                      )}
                    </div>
                    {isExpanded && <ul>{section.categories.map((category) => <li key={category}><button type="button" onClick={() => choose(section, category)}>{t(category)}</button></li>)}</ul>}
                  </li>
                );
              })}
            </ul>
          </aside>
        </div>
      )}
    </>
  );
}
