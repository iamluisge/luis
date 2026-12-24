"use client";

import { useCallback, useEffect, useMemo, useState, type FormEvent } from "react";
import Image from "next/image";
import { products, type Product } from "@/app/data/products";
import AccountPanel from "@/components/account-panel";

const categories = ["Todo", "Hogar", "Tecnología", "Moda", "Accesorios"] as const;
type CategoryFilter = (typeof categories)[number];

const formatPrice = (amount: number) =>
  new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP", maximumFractionDigits: 0 }).format(amount);

const productPhotos: Record<string, string> = {
  "termo-nomada": "https://images.unsplash.com/photo-1529139574466-a303027c1d8b?auto=format&fit=crop&w=900&q=85",
  "lampara-nube": "https://images.unsplash.com/photo-1525507119028-ed4c629a60a3?auto=format&fit=crop&w=900&q=85",
  "audifonos-pulse": "https://images.unsplash.com/photo-1539109136881-3be0616acf4b?auto=format&fit=crop&w=900&q=85",
  "bolso-diario": "https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=85",
  "taza-manana": "https://images.unsplash.com/photo-1523398002811-999ca8dec234?auto=format&fit=crop&w=900&q=85",
  "reloj-mini": "https://images.unsplash.com/photo-1490481651871-ab68de25d43d?auto=format&fit=crop&w=900&q=85",
  "camara-instant": "https://images.unsplash.com/photo-1483985988355-763728e1935b?auto=format&fit=crop&w=900&q=85",
  "gafas-sol": "https://images.unsplash.com/photo-1496747611176-843222e1e57c?auto=format&fit=crop&w=900&q=85",
};

function isStoredCart(value: unknown): value is Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([id, quantity]) =>
    products.some((product) => product.id === id) &&
    typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0
  );
}

export default function Storefront() {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("Todo");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [cartOpen, setCartOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [hydrated, setHydrated] = useState(false);
  const whatsappNumber = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
  const canSendOrder = whatsappNumber.length >= 8 && whatsappNumber.length <= 15;
  const openAccount = useCallback(() => setAccountOpen(true), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);

  useEffect(() => {
    const storedCart = window.localStorage.getItem("winkel-cart");
    if (!storedCart) { setHydrated(true); return; }
    try {
      const parsed: unknown = JSON.parse(storedCart);
      if (isStoredCart(parsed)) setCart(parsed);
      else window.localStorage.removeItem("winkel-cart");
    } catch {
      window.localStorage.removeItem("winkel-cart");
    }
    setHydrated(true);
  }, []);

  useEffect(() => {
    if (hydrated) window.localStorage.setItem("winkel-cart", JSON.stringify(cart));
  }, [cart, hydrated]);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("es");
    return products.filter((product) => {
      const inCategory = activeCategory === "Todo" || product.category === activeCategory;
      const matches = `${product.name} ${product.description} ${product.category}`.toLocaleLowerCase("es").includes(query);
      return inCategory && matches;
    });
  }, [activeCategory, search]);

  const cartProducts = products.filter((product) => cart[product.id]);
  const itemCount = Object.values(cart).reduce((total, quantity) => total + quantity, 0);
  const subtotal = cartProducts.reduce((total, product) => total + product.price * cart[product.id], 0);

  function changeQuantity(product: Product, delta: number) {
    setCart((current) => {
      const quantity = (current[product.id] ?? 0) + delta;
      const next = { ...current };
      if (quantity <= 0) delete next[product.id];
      else next[product.id] = quantity;
      return next;
    });
  }

  function sendOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSendOrder || cartProducts.length === 0) return;
    const lines = cartProducts.map((product) =>
      `• ${product.name} x${cart[product.id]} — ${formatPrice(product.price * cart[product.id])}`
    );
    const message = ["¡Hola! Quiero hacer este pedido en Winkel:", "", ...lines, "", `Subtotal: ${formatPrice(subtotal)}`, `Nombre: ${customerName.trim()}`, `Dirección: ${deliveryAddress.trim()}`].join("\n");
    window.open(`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <main>
      <header className="site-header">
        <a className="wordmark" href="#" aria-label="Winkel, inicio">
          <Image className="brand-logo" src="/winkel-logo.png" alt="winkel" width={116} height={50} priority />
        </a>
        <nav className="category-nav" aria-label="Categorías">
          {["Novedades", "Mujeres", "Hombres", "Jeans", "Lanzamiento de Vault", "Tienda de estampas", "Propósito"].map((label) => (
            <a className="nav-link" href={label === "Propósito" ? "#sobre-winkel" : "#catalogo"} key={label}>{label}</a>
          ))}
        </nav>
        <div className="header-actions">
          <label className="search-box">
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg>
            <input aria-label="Buscar productos" placeholder="Buscar" value={search} onChange={(event) => setSearch(event.target.value)} />
          </label>
          <button className="header-icon region-button" type="button" aria-label="Cambiar región">🇩🇴</button>
          <button className="header-icon" type="button" aria-label="Favoritos">♡</button>
          <button className="header-icon cart-button" type="button" aria-label={`Abrir carrito, ${itemCount} artículos`} onClick={() => setCartOpen(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 4h2l2.4 11.2a2 2 0 0 0 2 1.6h7.9a2 2 0 0 0 2-1.6L21 8H6" /><circle cx="10" cy="21" r="1" /><circle cx="18" cy="21" r="1" /></svg>
            {itemCount > 0 && <span className="cart-count">{itemCount}</span>}
          </button>
          <button className="account-button" type="button" onClick={openAccount}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3" /><path d="M5.5 20c.8-4 3-6 6.5-6s5.7 2 6.5 6" /></svg>
            <span>Ingresa o crea una cuenta</span>
          </button>
        </div>
      </header>

      <section className="catalog" id="catalogo">
        <div className="catalog-tools">
          <button className="filter-main" type="button">Todo Mujeres <span>⌄</span></button>
          <button className="filter-pill" type="button"><span className="filter-icon">≛</span> Filtrar</button>
          <button className="filter-pill" type="button"><span className="sort-icon">↕</span> Ordenar</button>
          {categories.map((category) => (
            <button key={category} className={`filter-pill category-pill${activeCategory === category ? " selected" : ""}`} type="button" aria-pressed={activeCategory === category} onClick={() => setActiveCategory(category)}>{category}</button>
          ))}
          <button className="filter-pill" type="button">Talla</button>
          <button className="filter-pill" type="button">Color</button>
          <button className="filter-pill" type="button">Largo</button>
        </div>

        {visibleProducts.length > 0 ? (
          <div className="product-grid">
            {visibleProducts.map((product) => (
              <article className="product-card" key={product.id}>
                <div className="product-art">
                  <Image src={productPhotos[product.id]} alt={product.name} fill sizes="(max-width: 760px) 50vw, 25vw" priority={false} />
                  {product.badge && <span className="product-badge">{product.badge}</span>}
                  <button className="wishlist-button" type="button" aria-label={`Añadir ${product.name} a favoritos`} onClick={() => changeQuantity(product, 1)}>♡</button>
                  <button className="quick-add" type="button" aria-label={`Añadir ${product.name} al carrito`} onClick={() => changeQuantity(product, 1)}>+</button>
                </div>
                <div className="product-info">
                  <div className="swatches" aria-label="Colores disponibles">
                    <span className="swatch swatch-dark" /><span className="swatch swatch-blue" /><span className="swatch swatch-red" /><span className="swatch swatch-gold" />
                  </div>
                  {product.badge && <span className="product-state">¡Nuevo!</span>}
                  <div className="product-title-row"><h3>{product.name}</h3></div>
                  <p>{product.description}</p>
                  <strong className="product-price">{formatPrice(product.price)}</strong>
                </div>
              </article>
            ))}
          </div>
        ) : (
          <div className="empty-search"><strong>No encontramos ese producto</strong><button type="button" onClick={() => { setSearch(""); setActiveCategory("Todo"); }}>Ver todos</button></div>
        )}
      </section>

      <AccountPanel open={accountOpen} onClose={closeAccount} onOpen={openAccount} />

      {cartOpen && (
        <div className="drawer-backdrop">
          <button className="backdrop-dismiss" type="button" aria-label="Cerrar carrito" onClick={() => setCartOpen(false)} />
          <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title">
            <div className="drawer-heading"><div><span className="eyebrow">TU SELECCIÓN</span><h2 id="cart-title">Mi carrito <span>({itemCount})</span></h2></div><button className="close-button" type="button" aria-label="Cerrar" onClick={() => setCartOpen(false)}>×</button></div>
            {cartProducts.length > 0 ? (
              <>
                <div className="cart-items">{cartProducts.map((product) => (
                  <div className="cart-item" key={product.id}><div className="cart-item-art">{product.emoji}</div><div className="cart-item-details"><strong>{product.name}</strong><span>{formatPrice(product.price)}</span><div className="quantity-control"><button type="button" onClick={() => changeQuantity(product, -1)}>−</button><span>{cart[product.id]}</span><button type="button" onClick={() => changeQuantity(product, 1)}>+</button></div></div><strong className="line-total">{formatPrice(product.price * cart[product.id])}</strong></div>
                ))}</div>
                <div className="cart-summary"><div className="subtotal-row"><span>Subtotal</span><strong>{formatPrice(subtotal)}</strong></div><form className="order-form" onSubmit={sendOrder}><label>Tu nombre<input required value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label><label>Dirección de entrega<textarea required value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} rows={2} /></label>{canSendOrder && <button className="primary-button checkout-button" type="submit">Enviar pedido por WhatsApp</button>}</form></div>
              </>
            ) : (
              <div className="empty-cart"><strong>Tu carrito está vacío</strong><button className="primary-button" type="button" onClick={() => setCartOpen(false)}>Ir a la tienda</button></div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
