"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Image from "next/image";
import { products, type Category, type Product, type ProductPhoto } from "@/app/data/products";
import AccountPanel from "@/components/account-panel";
import { isRegionCode, regionCodes, regions, translate, type RegionCode, type Translate } from "@/lib/i18n";

const categories = ["Todo", "Hogar", "Tecnología", "Moda", "Accesorios"] as const;
type CategoryFilter = (typeof categories)[number];
type ProductSelection = { color: string; design: string; size: string; photoIndex: number };

const formatPrice = (amount: number) =>
  new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP", maximumFractionDigits: 0 }).format(amount);

function uniqueOptions(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

function selectionFor(product: Product, requested?: Partial<ProductSelection>): ProductSelection {
  const variants = product.variants ?? [];
  const colors = uniqueOptions(variants.map((variant) => variant.color));
  const color = colors.includes(requested?.color ?? "") ? requested?.color ?? "" : colors[0] ?? "";
  const colorVariants = variants.filter((variant) => variant.color === color);
  const designs = uniqueOptions(colorVariants.map((variant) => variant.design));
  const design = designs.includes(requested?.design ?? "") ? requested?.design ?? "" : designs[0] ?? "";
  const designVariants = colorVariants.filter((variant) => variant.design === design);
  const sizes = uniqueOptions(designVariants.map((variant) => variant.size));
  const size = sizes.includes(requested?.size ?? "") ? requested?.size ?? "" : sizes[0] ?? "";
  const colorPhotos = (product.photos ?? []).filter((photo) => photo.color === color);
  const photoIndex = Math.min(requested?.photoIndex ?? 0, Math.max(0, colorPhotos.length - 1));
  return { color, design, size, photoIndex };
}

function cartLineKey(productId: string, selection: ProductSelection) {
  if (!selection.color && !selection.design && !selection.size) return productId;
  return `${productId}::${encodeURIComponent(selection.color)}::${encodeURIComponent(selection.design)}::${encodeURIComponent(selection.size)}`;
}

function parseCartLineKey(key: string) {
  const [productId, color, design, size, ...extra] = key.split("::");
  if (extra.length > 0) return null;
  try {
    return {
      productId,
      color: color === undefined ? "" : decodeURIComponent(color),
      design: design === undefined ? "" : decodeURIComponent(design),
      size: size === undefined ? "" : decodeURIComponent(size),
    };
  } catch {
    return null;
  }
}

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

const MAX_SOURCE_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_COMPRESSED_IMAGE_SIZE = 3 * 1024 * 1024;

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

async function compressSearchImage(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Elige un archivo de imagen para buscar.");
  }
  if (file.size > MAX_SOURCE_IMAGE_SIZE) {
    throw new Error("La foto debe pesar menos de 20 MB.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("Este navegador no puede procesar la foto. Prueba con una imagen JPG o PNG.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No pudimos leer la foto. Prueba con una imagen JPG o PNG.");
  }

  const maxDimension = 1200;
  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("No pudimos preparar la foto. Inténtalo otra vez.");
  }

  try {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  const compressed = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("No pudimos preparar la foto. Inténtalo otra vez.")),
      "image/jpeg",
      0.8,
    );
  });
  if (compressed.size > MAX_COMPRESSED_IMAGE_SIZE) {
    throw new Error("La foto quedó demasiado pesada. Elige una imagen más pequeña.");
  }
  return compressed;
}

function isStoredCart(value: unknown): value is Record<string, number> {
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(([key, quantity]) => {
    const line = parseCartLineKey(key);
    return line !== null &&
      (products.some((product) => product.id === line.productId) || /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(line.productId)) &&
      typeof quantity === "number" && Number.isSafeInteger(quantity) && quantity > 0;
  });
}

function CountryFlag({ country }: { country: RegionCode }) {
  return (
    <svg className="country-flag" viewBox="0 0 24 16" aria-hidden="true" focusable="false">
      {country === "do" ? (
        <>
          <rect width="24" height="16" fill="#fff" />
          <path d="M0 0h10.4v6.4H0zM13.6 9.6H24V16H13.6z" fill="#002d62" />
          <path d="M13.6 0H24v6.4H13.6zM0 9.6h10.4V16H0z" fill="#ce1126" />
          <circle cx="12" cy="8" r="1.1" fill="#00763d" />
        </>
      ) : country === "ht" ? (
        <>
          <rect width="24" height="8" fill="#00209f" />
          <rect y="8" width="24" height="8" fill="#d21034" />
          <rect x="9" y="5" width="6" height="6" rx="1" fill="#fff" />
          <path d="M10 6h4v4h-4z" fill="#008751" />
        </>
      ) : (
        <>
          <rect width="24" height="16" fill="#fff" />
          <path d="M0 .615h24M0 3.077h24M0 5.538h24M0 8h24M0 10.462h24M0 12.923h24M0 15.385h24" stroke="#b22234" strokeWidth="1.231" />
          <rect width="10.4" height="8.615" fill="#3c3b6e" />
          <path d="M1.7 1.6h8M3.2 3.4h5M1.7 5.2h8M3.2 7h5" stroke="#fff" strokeWidth=".9" strokeLinecap="round" strokeDasharray="0 2.3" />
        </>
      )}
      <rect x=".25" y=".25" width="23.5" height="15.5" rx="1.5" fill="none" stroke="rgba(0,0,0,.16)" strokeWidth=".5" />
    </svg>
  );
}

export default function Storefront() {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("Todo");
  const [search, setSearch] = useState("");
  const [cart, setCart] = useState<Record<string, number>>({});
  const [favoriteProductIds, setFavoriteProductIds] = useState<Set<string>>(() => new Set());
  const [selectedRegion, setSelectedRegion] = useState<RegionCode>("do");
  const language = regions[selectedRegion].language;
  const t = useCallback<Translate>((text, values) => translate(language, text, values), [language]);
  const [regionMenuOpen, setRegionMenuOpen] = useState(false);
  const [publishedProducts, setPublishedProducts] = useState<Product[]>([]);
  const [selectionByProduct, setSelectionByProduct] = useState<Record<string, ProductSelection>>({});
  const [quickViewProduct, setQuickViewProduct] = useState<Product | null>(null);
  const [quickViewQuantity, setQuickViewQuantity] = useState(1);
  const [cartOpen, setCartOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [customerName, setCustomerName] = useState("");
  const [deliveryAddress, setDeliveryAddress] = useState("");
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoSearchState, setPhotoSearchState] = useState<"idle" | "searching" | "results">("idle");
  const [photoMatches, setPhotoMatches] = useState<string[]>([]);
  const [photoSearchError, setPhotoSearchError] = useState("");
  const photoInputRef = useRef<HTMLInputElement>(null);
  const regionSelectorRef = useRef<HTMLDivElement>(null);
  const quickViewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const quickViewCloseRef = useRef<HTMLButtonElement>(null);
  const [hydrated, setHydrated] = useState(false);
  const whatsappNumber = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "") ?? "";
  const canSendOrder = whatsappNumber.length >= 8 && whatsappNumber.length <= 15;
  const openAccount = useCallback(() => setAccountOpen(true), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  const toggleFavorite = (productId: string) => {
    setFavoriteProductIds((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      return next;
    });
  };
  const availableProducts = useMemo(() => [
    ...products,
    ...publishedProducts.filter((published) => !products.some((product) => product.id === published.id)),
  ], [publishedProducts]);

  useEffect(() => {
    let active = true;
    async function loadPublishedProducts() {
      try {
        const response = await fetch("/api/inventory/products", { cache: "no-store" });
        const result: unknown = await response.json();
        if (!response.ok || !isRecord(result) || !Array.isArray(result.products)) {
          console.warn("No se pudieron cargar los productos publicados.", result);
          return;
        }
        const validCategories = new Set<string>(categories);
        const dynamicProducts = result.products.flatMap((item): Product[] => {
          if (
            !isRecord(item) ||
            typeof item.id !== "string" ||
            typeof item.name !== "string" ||
            typeof item.description !== "string" ||
            typeof item.category !== "string" ||
            !validCategories.has(item.category) ||
            typeof item.price !== "number" ||
            !Number.isFinite(item.price) ||
            item.price <= 0
          ) return [];

          const variants = Array.isArray(item.variants)
            ? item.variants.flatMap((variant) => {
                if (
                  !isRecord(variant) ||
                  typeof variant.color !== "string" ||
                  typeof variant.design !== "string" ||
                  typeof variant.size !== "string" ||
                  typeof variant.stock !== "number" ||
                  !Number.isSafeInteger(variant.stock) ||
                  variant.stock < 0
                ) return [];
                return [{
                  color: variant.color,
                  design: variant.design,
                  size: variant.size,
                  stock: variant.stock,
                }];
              })
            : [];
          const photos: ProductPhoto[] = Array.isArray(item.photos)
            ? item.photos.flatMap((photo): ProductPhoto[] => {
                if (
                  !isRecord(photo) ||
                  typeof photo.color !== "string" ||
                  typeof photo.url !== "string" ||
                  !photo.url.startsWith("https://") ||
                  typeof photo.sort_order !== "number" ||
                  !Number.isSafeInteger(photo.sort_order)
                ) return [];
                return [{ color: photo.color, url: photo.url, sort_order: photo.sort_order }];
              })
            : [];
          return [{
            id: item.id,
            name: item.name,
            description: item.description,
            category: item.category as Category,
            price: item.price,
            emoji: "📦",
            color: "sand",
            variants,
            photos,
          }];
        });
        if (active) setPublishedProducts(dynamicProducts);
      } catch (error) {
        console.error("Falló la carga de los productos publicados.", error);
      }
    }

    void loadPublishedProducts();
    return () => { active = false; };
  }, []);

  useEffect(() => {
    const accountAction = new URLSearchParams(window.location.search).get("account");
    if (accountAction === "login" || accountAction === "verified" || accountAction === "recovery") {
      setAccountOpen(true);
    }
  }, []);

  useEffect(() => {
    const savedRegion = window.localStorage.getItem("winkel-region");
    if (isRegionCode(savedRegion)) setSelectedRegion(savedRegion);
  }, []);

  useEffect(() => {
    document.documentElement.lang = language;
    document.title = t("Winkel — Encuentra algo que te encante");
  }, [language, t]);

  useEffect(() => {
    if (!regionMenuOpen) return;
    const closeOnOutsideClick = (event: MouseEvent) => {
      if (event.target instanceof Node && !regionSelectorRef.current?.contains(event.target)) {
        setRegionMenuOpen(false);
      }
    };
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key === "Escape") setRegionMenuOpen(false);
    };
    document.addEventListener("mousedown", closeOnOutsideClick);
    document.addEventListener("keydown", closeOnEscape);
    return () => {
      document.removeEventListener("mousedown", closeOnOutsideClick);
      document.removeEventListener("keydown", closeOnEscape);
    };
  }, [regionMenuOpen]);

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

  useEffect(() => {
    if (!photoPreview) return;
    return () => URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => {
    if (!quickViewProduct) return;

    const previousOverflow = document.body.style.overflow;
    const trigger = quickViewTriggerRef.current;
    document.body.style.overflow = "hidden";
    quickViewCloseRef.current?.focus();

    function closeOnEscape(event: KeyboardEvent) {
      if (event.key === "Escape") setQuickViewProduct(null);
    }
    window.addEventListener("keydown", closeOnEscape);
    return () => {
      document.body.style.overflow = previousOverflow;
      window.removeEventListener("keydown", closeOnEscape);
      trigger?.focus();
      quickViewTriggerRef.current = null;
    };
  }, [quickViewProduct]);

  const visibleProducts = useMemo(() => {
    const query = search.trim().toLocaleLowerCase("es");
    return availableProducts.filter((product) => {
      const inCategory = activeCategory === "Todo" || product.category === activeCategory;
      const matches = [product.name, product.description, product.category]
        .flatMap((text) => [text, t(text)])
        .join(" ")
        .toLocaleLowerCase("es").includes(query);
      return inCategory && matches;
    });
  }, [activeCategory, availableProducts, search, t]);

  const productsToDisplay = useMemo(() => {
    if (photoSearchState === "searching") return [];
    if (photoSearchState === "results") {
      return availableProducts.filter((product) => photoMatches.includes(product.id));
    }
    return visibleProducts;
  }, [availableProducts, photoMatches, photoSearchState, visibleProducts]);

  const cartLines = Object.entries(cart).flatMap(([key, quantity]) => {
    const selection = parseCartLineKey(key);
    if (!selection) return [];
    const product = availableProducts.find((item) => item.id === selection.productId);
    return product ? [{ key, product, quantity, selection }] : [];
  });
  const itemCount = Object.values(cart).reduce((total, quantity) => total + quantity, 0);
  const subtotal = cartLines.reduce((total, line) => total + line.product.price * line.quantity, 0);
  const quickViewSelection = quickViewProduct
    ? selectionFor(quickViewProduct, selectionByProduct[quickViewProduct.id])
    : null;
  const quickViewVariants = quickViewProduct?.variants ?? [];
  const quickViewColors = uniqueOptions(quickViewVariants.map((variant) => variant.color));
  const quickViewColorVariants = quickViewVariants.filter((variant) => variant.color === quickViewSelection?.color);
  const quickViewDesigns = uniqueOptions(quickViewColorVariants.map((variant) => variant.design));
  const quickViewDesignVariants = quickViewColorVariants.filter((variant) => variant.design === quickViewSelection?.design);
  const quickViewSizes = uniqueOptions(quickViewDesignVariants.map((variant) => variant.size));
  const quickViewVariant = quickViewVariants.find((variant) =>
    variant.color === quickViewSelection?.color &&
    variant.design === quickViewSelection?.design &&
    variant.size === quickViewSelection?.size
  );
  const quickViewCartKey = quickViewProduct && quickViewSelection
    ? cartLineKey(quickViewProduct.id, quickViewSelection)
    : "";
  const quickViewCartQuantity = cart[quickViewCartKey] ?? 0;
  const quickViewRemainingStock = quickViewVariant
    ? Math.max(0, quickViewVariant.stock - quickViewCartQuantity)
    : undefined;
  const quickViewCanAdd = quickViewProduct !== null &&
    quickViewSelection !== null &&
    (quickViewRemainingStock === undefined || quickViewRemainingStock >= quickViewQuantity);
  const quickViewPhotos = quickViewProduct && quickViewSelection
    ? (quickViewProduct.photos ?? [])
        .filter((photo) => photo.color === quickViewSelection.color)
        .sort((first, second) => first.sort_order - second.sort_order)
    : [];
  const quickViewImage = quickViewPhotos[quickViewSelection?.photoIndex ?? 0]?.url ??
    (quickViewProduct ? productPhotos[quickViewProduct.id] : undefined);

  async function handlePhotoSelection(event: ChangeEvent<HTMLInputElement>) {
    const file = event.currentTarget.files?.[0];
    event.currentTarget.value = "";
    if (!file) return;

    setPhotoPreview(URL.createObjectURL(file));
    setPhotoSearchState("searching");
    setPhotoMatches([]);
    setPhotoSearchError("");
    setSearch("");
    setActiveCategory("Todo");

    try {
      const image = await compressSearchImage(file);
      const formData = new FormData();
      formData.append("image", image, "winkel-search.jpg");
      const response = await fetch("/api/product-image-search", { method: "POST", body: formData });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        const message = isRecord(result) && typeof result.error === "string"
          ? result.error
          : "No pudimos analizar la foto. Inténtalo otra vez.";
        throw new Error(message);
      }
      if (!isRecord(result) || !Array.isArray(result.productIds)) {
        throw new Error("No recibimos resultados válidos. Inténtalo otra vez.");
      }

      const productIds = new Set(availableProducts.map((product) => product.id));
      const matches = [...new Set(
        result.productIds.filter((id): id is string => typeof id === "string" && productIds.has(id)),
      )].slice(0, 4);
      setPhotoMatches(matches);
      setPhotoSearchState("results");
      document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth", block: "start" });
    } catch (error) {
      setPhotoSearchState("idle");
      setPhotoSearchError(error instanceof Error ? error.message : "No pudimos analizar la foto. Inténtalo otra vez.");
    }
  }

  function clearPhotoSearch() {
    setPhotoPreview(null);
    setPhotoSearchState("idle");
    setPhotoMatches([]);
    setPhotoSearchError("");
  }

  function changeSelectedQuantity(product: Product, delta: number, selection: ProductSelection) {
    const key = cartLineKey(product.id, selection);
    setCart((current) => {
      const quantity = (current[key] ?? 0) + delta;
      const selectedVariant = (product.variants ?? []).find((variant) =>
        variant.color === selection.color &&
        variant.design === selection.design &&
        variant.size === selection.size
      );
      if (delta > 0 && selectedVariant && quantity > selectedVariant.stock) return current;
      const next = { ...current };
      if (quantity <= 0) delete next[key];
      else next[key] = quantity;
      return next;
    });
  }

  function updateProductSelection(product: Product, selection: ProductSelection) {
    setSelectionByProduct((current) => ({ ...current, [product.id]: selectionFor(product, selection) }));
  }

  function openQuickView(product: Product, trigger: HTMLButtonElement) {
    quickViewTriggerRef.current = trigger;
    setQuickViewQuantity(1);
    setQuickViewProduct(product);
  }

  function updateQuickViewSelection(selection: Partial<ProductSelection>) {
    if (!quickViewProduct || !quickViewSelection) return;
    updateProductSelection(quickViewProduct, { ...quickViewSelection, ...selection });
    setQuickViewQuantity(1);
  }

  function addQuickViewToCart() {
    if (!quickViewProduct || !quickViewSelection || !quickViewCanAdd) return;
    changeSelectedQuantity(quickViewProduct, quickViewQuantity, quickViewSelection);
    setQuickViewProduct(null);
    setCartOpen(true);
  }

  function sendOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!canSendOrder || cartLines.length === 0) return;
    const lines = cartLines.map(({ product, quantity, selection }) => {
      const options = [selection.color, selection.design, selection.size].filter(Boolean).join(" · ");
      return `• ${product.name}${options ? ` (${options})` : ""} x${quantity} — ${formatPrice(product.price * quantity)}`;
    });
    const message = ["¡Hola! Quiero hacer este pedido en Winkel:", "", ...lines, "", `Subtotal: ${formatPrice(subtotal)}`, `Nombre: ${customerName.trim()}`, `Dirección: ${deliveryAddress.trim()}`].join("\n");
    window.open(`https://wa.me/${whatsappNumber}?text=${encodeURIComponent(message)}`, "_blank", "noopener,noreferrer");
  }

  return (
    <main>
      <header className="site-header">
        <a className="wordmark" href="#" aria-label={t("Winkel, inicio")}>
          <Image className="brand-logo" src="/winkel-logo.png" alt="winkel" width={116} height={50} priority />
        </a>
        <div className="header-search">
          <div className="search-tools">
            <label className="search-box">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg>
              <input
                aria-label={t("Buscar productos")}
                placeholder={t("Buscar")}
                value={search}
                onChange={(event) => {
                  setSearch(event.target.value);
                  clearPhotoSearch();
                }}
              />
            </label>
            <button
              className="photo-search-button"
              type="button"
              aria-label={t("Buscar productos por foto")}
              title={t("Buscar productos por foto")}
              disabled={photoSearchState === "searching"}
              onClick={() => photoInputRef.current?.click()}
            >
              <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h3l1.5-2h7L17 7h3a1 1 0 0 1 1 1v10a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V8a1 1 0 0 1 1-1Z" /><circle cx="12" cy="13" r="3.5" /></svg>
              <span>{t("Foto")}</span>
            </button>
            <input
              ref={photoInputRef}
              className="photo-search-input"
              type="file"
              accept="image/*"
              capture="environment"
              aria-label={t("Tomar o subir una foto del artículo")}
              onChange={handlePhotoSelection}
            />
          </div>
        </div>
        <div className="header-actions">
          <span className="header-action-divider" aria-hidden="true" />
          <div className="region-selector" ref={regionSelectorRef}>
            <button
              className="header-icon region-button"
              type="button"
              aria-label={t("País seleccionado: {country}. Cambiar país", { country: regions[selectedRegion].name })}
              aria-haspopup="menu"
              aria-expanded={regionMenuOpen}
              aria-controls="region-menu"
              onClick={() => setRegionMenuOpen((open) => !open)}
            >
              <CountryFlag country={selectedRegion} />
            </button>
            {regionMenuOpen && (
              <div className="region-menu" id="region-menu" role="menu" aria-label={t("Seleccionar país")}>
                {regionCodes.map((region) => (
                  <button
                    className="region-option"
                    type="button"
                    role="menuitemradio"
                    aria-checked={selectedRegion === region}
                    key={region}
                    onClick={() => {
                      window.localStorage.setItem("winkel-region", region);
                      setSelectedRegion(region);
                      setRegionMenuOpen(false);
                    }}
                  >
                    <CountryFlag country={region} />
                    <span lang={regions[region].language}>{regions[region].name} <small>{regions[region].languageName}</small></span>
                    {selectedRegion === region && <span className="region-check" aria-hidden="true">✓</span>}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="header-icon account-button" type="button" aria-label={t("Mi cuenta")} title={t("Mi cuenta")} onClick={openAccount}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3" /><path d="M5.5 20c.8-4 3-6 6.5-6s5.7 2 6.5 6" /></svg>
          </button>
          <button className="header-icon favorites-button" type="button" aria-label={t("Favoritos")} title={t("Favoritos")}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" /></svg>
          </button>
          <button className="header-icon cart-button" type="button" aria-label={t("Abrir carrito, {count} artículos", { count: itemCount })} onClick={() => setCartOpen(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
            {itemCount > 0 && <span className="cart-count">{itemCount}</span>}
          </button>
        </div>
      </header>

      <section className="catalog" id="catalogo">
        <div className="catalog-tools">
          <button className="filter-main" type="button">{t("Todo Mujeres")} <span>⌄</span></button>
          <button className="filter-pill" type="button"><span className="filter-icon">≛</span> {t("Filtrar")}</button>
          <button className="filter-pill" type="button"><span className="sort-icon">↕</span> {t("Ordenar")}</button>
          {categories.map((category) => (
            <button
              key={category}
              className={`filter-pill category-pill${activeCategory === category ? " selected" : ""}`}
              type="button"
              aria-pressed={activeCategory === category}
              onClick={() => {
                setActiveCategory(category);
                clearPhotoSearch();
              }}
            >
              {t(category)}
            </button>
          ))}
          <button className="filter-pill" type="button">{t("Talla")}</button>
          <button className="filter-pill" type="button">{t("Color")}</button>
          <button className="filter-pill" type="button">{t("Largo")}</button>
        </div>

        {photoPreview && (
          <div className="photo-search-panel" aria-live="polite">
            <Image className="photo-search-preview" src={photoPreview} alt={t("Foto elegida para buscar artículos")} width={88} height={88} unoptimized />
            <div className="photo-search-copy">
              <span className="eyebrow">{t("BÚSQUEDA VISUAL")}</span>
              <strong>
                {photoSearchState === "searching"
                  ? t("Buscando artículos parecidos…")
                  : photoSearchState === "results"
                    ? t("Artículos que coinciden o se parecen")
                    : t("No pudimos buscar esta foto")}
              </strong>
              <p>
                {photoSearchState === "searching"
                  ? t("Estamos comparando tu foto con los artículos de Winkel.")
                  : photoSearchState === "results"
                    ? t("Encontramos estas opciones en la tienda.")
                    : t("Prueba con otra foto más clara o vuelve a intentarlo.")}
              </p>
              <small>{t("La foto se envía a OpenAI para analizarla. Winkel no la guarda; OpenAI aplica sus propias políticas de retención.")}</small>
              {photoSearchError && <p className="photo-search-error" role="alert">{t(photoSearchError)}</p>}
            </div>
            <button className="photo-search-close" type="button" aria-label={t("Cerrar búsqueda por foto")} onClick={clearPhotoSearch}>×</button>
          </div>
        )}

        {photoSearchState === "results" && productsToDisplay.length === 0 ? (
          <div className="empty-search">
            <strong>{t("No encontramos artículos parecidos")}</strong>
            <p>{t("Prueba con otra foto o mira todo el catálogo.")}</p>
            <button type="button" onClick={clearPhotoSearch}>{t("Ver todos los artículos")}</button>
          </div>
        ) : productsToDisplay.length > 0 ? (
          <div className="product-grid">
            {productsToDisplay.map((product) => {
              const selection = selectionFor(product, selectionByProduct[product.id]);
              const colorPhotos = (product.photos ?? [])
                .filter((photo) => photo.color === selection.color)
                .sort((first, second) => first.sort_order - second.sort_order);
              const selectedPhoto = colorPhotos[selection.photoIndex];
              const productImage = selectedPhoto?.url ?? productPhotos[product.id];

              return (
                <article className="product-card" key={product.id}>
                  <div className="product-art">
                    {productImage
                      ? <Image src={productImage} alt={[product.name, selection.color].filter(Boolean).map((text) => t(text)).join(", ")} fill sizes="(max-width: 760px) 50vw, 25vw" priority={false} />
                      : <span className="product-emoji">{product.emoji}</span>}
                    {product.badge && <span className="product-badge">{t(product.badge)}</span>}
                    <button
                      className={`product-favorite-button${favoriteProductIds.has(product.id) ? " is-favorite" : ""}`}
                      type="button"
                      aria-label={t(favoriteProductIds.has(product.id) ? "Quitar {name} de favoritos" : "Añadir {name} a favoritos", { name: t(product.name) })}
                      aria-pressed={favoriteProductIds.has(product.id)}
                      onClick={() => toggleFavorite(product.id)}
                    >
                      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" /></svg>
                    </button>
                  </div>
                  <div className="product-info">
                    <div className="product-title-row"><h3>{t(product.name)}</h3></div>
                    <p>{t(product.description)}</p>
                    <strong className="product-price">{formatPrice(product.price)}</strong>
                    <button
                      className="product-add-button"
                      type="button"
                      onClick={(event) => openQuickView(product, event.currentTarget)}
                    >
                      {t("Ver producto")}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        ) : photoSearchState === "searching" ? null : (
          <div className="empty-search"><strong>{t("No encontramos ese producto")}</strong><button type="button" onClick={() => { setSearch(""); setActiveCategory("Todo"); }}>{t("Ver todos")}</button></div>
        )}
      </section>

      {quickViewProduct && quickViewSelection && (
        <div
          className="quick-view-backdrop"
          onMouseDown={(event) => {
            if (event.target === event.currentTarget) setQuickViewProduct(null);
          }}
        >
          <section className="quick-view-dialog" role="dialog" aria-modal="true" aria-labelledby="quick-view-title">
            <button
              ref={quickViewCloseRef}
              className="quick-view-close"
              type="button"
              aria-label={t("Cerrar detalles del producto")}
              onClick={() => setQuickViewProduct(null)}
            >
              ×
            </button>
            <div className="quick-view-gallery">
              <div className="quick-view-image">
                {quickViewImage
                  ? <Image src={quickViewImage} alt={[quickViewProduct.name, quickViewSelection.color].filter(Boolean).map((text) => t(text)).join(", ")} fill sizes="(max-width: 760px) 100vw, 55vw" />
                  : <span className="quick-view-emoji">{quickViewProduct.emoji}</span>}
              </div>
              {quickViewPhotos.length > 1 && (
                <div className="quick-view-thumbnails" aria-label={t("Fotos del producto")}>
                  {quickViewPhotos.map((photo, index) => (
                    <button
                      className={index === quickViewSelection.photoIndex ? "selected" : ""}
                      key={photo.url}
                      type="button"
                      aria-label={t("Ver foto {number} de {name}", { number: index + 1, name: t(quickViewProduct.name) })}
                      aria-pressed={index === quickViewSelection.photoIndex}
                      onClick={() => updateQuickViewSelection({ photoIndex: index })}
                    >
                      <Image src={photo.url} alt="" width={64} height={80} />
                    </button>
                  ))}
                </div>
              )}
            </div>
            <div className="quick-view-content">
              <span className="eyebrow">{t("DETALLES DEL PRODUCTO")}</span>
              <span className="quick-view-category">{t(quickViewProduct.category)}</span>
              <h2 id="quick-view-title">{t(quickViewProduct.name)}</h2>
              <strong className="quick-view-price">{formatPrice(quickViewProduct.price)}</strong>
              <p className="quick-view-description">{t(quickViewProduct.description)}</p>

              {quickViewColors.length > 0 && (
                <fieldset className="quick-view-option">
                  <legend>{t("Color")} <strong>{t(quickViewSelection.color)}</strong></legend>
                  <div className="quick-view-choices">
                    {quickViewColors.map((color) => {
                      const inStock = quickViewVariants.some((variant) => variant.color === color && variant.stock > 0);
                      return (
                        <button
                          className={quickViewSelection.color === color ? "selected" : ""}
                          key={color}
                          type="button"
                          aria-pressed={quickViewSelection.color === color}
                          disabled={!inStock}
                          onClick={() => updateQuickViewSelection({ color, photoIndex: 0 })}
                        >
                          {t(color)}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {quickViewDesigns.length > 0 && (
                <fieldset className="quick-view-option">
                  <legend>{t("Diseño")} <strong>{t(quickViewSelection.design)}</strong></legend>
                  <div className="quick-view-choices">
                    {quickViewDesigns.map((design) => {
                      const inStock = quickViewColorVariants.some((variant) => variant.design === design && variant.stock > 0);
                      return (
                        <button
                          className={quickViewSelection.design === design ? "selected" : ""}
                          key={design}
                          type="button"
                          aria-pressed={quickViewSelection.design === design}
                          disabled={!inStock}
                          onClick={() => updateQuickViewSelection({ design, size: "" })}
                        >
                          {t(design)}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {quickViewSizes.length > 0 && (
                <fieldset className="quick-view-option">
                  <legend>{t("Talla")} <strong>{quickViewSelection.size}</strong></legend>
                  <div className="quick-view-choices">
                    {quickViewSizes.map((size) => {
                      const variant = quickViewDesignVariants.find((item) => item.size === size);
                      return (
                        <button
                          className={quickViewSelection.size === size ? "selected" : ""}
                          key={size}
                          type="button"
                          aria-pressed={quickViewSelection.size === size}
                          disabled={!variant || variant.stock === 0}
                          onClick={() => updateQuickViewSelection({ size })}
                        >
                          {size}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              <div className="quick-view-purchase">
                <div className="quick-view-stock" aria-live="polite">
                  {quickViewVariant
                    ? quickViewRemainingStock
                      ? t("{count} disponible(s)", { count: quickViewRemainingStock })
                      : t("Agotado")
                    : t("Disponible para pedido")}
                </div>
                <div className="quick-view-quantity">
                  <span>{t("Cantidad")}</span>
                  <div className="quantity-control">
                    <button
                      type="button"
                      aria-label={t("Reducir cantidad")}
                      disabled={quickViewQuantity <= 1}
                      onClick={() => setQuickViewQuantity((quantity) => Math.max(1, quantity - 1))}
                    >
                      −
                    </button>
                    <span aria-live="polite">{quickViewQuantity}</span>
                    <button
                      type="button"
                      aria-label={t("Aumentar cantidad")}
                      disabled={quickViewRemainingStock !== undefined && quickViewQuantity >= quickViewRemainingStock}
                      onClick={() => setQuickViewQuantity((quantity) => quantity + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
                <button className="product-add-button quick-view-add" type="button" disabled={!quickViewCanAdd} onClick={addQuickViewToCart}>
                  {quickViewCanAdd
                    ? t("Añadir al carrito · {price}", { price: formatPrice(quickViewProduct.price * quickViewQuantity) })
                    : t("Sin existencias disponibles")}
                </button>
              </div>
            </div>
          </section>
        </div>
      )}

      <AccountPanel open={accountOpen} onClose={closeAccount} onOpen={openAccount} t={t} />

      {cartOpen && (
        <div className="drawer-backdrop">
          <button className="backdrop-dismiss" type="button" aria-label={t("Cerrar carrito")} onClick={() => setCartOpen(false)} />
          <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title">
            <div className="drawer-heading"><div><span className="eyebrow">{t("TU SELECCIÓN")}</span><h2 id="cart-title">{t("Mi carrito")} <span>({itemCount})</span></h2></div><button className="close-button" type="button" aria-label={t("Cerrar")} onClick={() => setCartOpen(false)}>×</button></div>
            {cartLines.length > 0 ? (
              <>
                <div className="cart-items">{cartLines.map(({ key, product, quantity, selection }) => {
                  const photo = (product.photos ?? [])
                    .filter((item) => item.color === selection.color)
                    .sort((first, second) => first.sort_order - second.sort_order)[0];
                  const normalizedSelection = selectionFor(product, selection);
                  const stockVariant = (product.variants ?? []).find((variant) =>
                    variant.color === normalizedSelection.color &&
                    variant.design === normalizedSelection.design &&
                    variant.size === normalizedSelection.size
                  );
                  const optionText = [selection.color, selection.design, selection.size].filter(Boolean).map((text) => t(text)).join(" · ");
                  return (
                    <div className="cart-item" key={key}>
                      <div className={`cart-item-art ${product.color}`}>
                        {photo
                          ? <Image src={photo.url} alt="" width={61} height={61} />
                          : product.emoji}
                      </div>
                      <div className="cart-item-details">
                        <strong>{t(product.name)}</strong>
                        {optionText && <span>{optionText}</span>}
                        <span>{formatPrice(product.price)}</span>
                        <div className="quantity-control">
                          <button type="button" aria-label={t("Quitar una unidad de {name}", { name: t(product.name) })} onClick={() => changeSelectedQuantity(product, -1, normalizedSelection)}>−</button>
                          <span>{quantity}</span>
                          <button type="button" aria-label={t("Añadir una unidad de {name}", { name: t(product.name) })} disabled={stockVariant !== undefined && quantity >= stockVariant.stock} onClick={() => changeSelectedQuantity(product, 1, normalizedSelection)}>+</button>
                        </div>
                      </div>
                      <strong className="line-total">{formatPrice(product.price * quantity)}</strong>
                    </div>
                  );
                })}</div>
                <div className="cart-summary"><div className="subtotal-row"><span>{t("Subtotal")}</span><strong>{formatPrice(subtotal)}</strong></div><form className="order-form" onSubmit={sendOrder}><label>{t("Tu nombre")}<input required value={customerName} onChange={(event) => setCustomerName(event.target.value)} /></label><label>{t("Dirección de entrega")}<textarea required value={deliveryAddress} onChange={(event) => setDeliveryAddress(event.target.value)} rows={2} /></label>{canSendOrder && <button className="primary-button checkout-button" type="submit">{t("Enviar pedido por WhatsApp")}</button>}</form></div>
              </>
            ) : (
              <div className="empty-cart"><strong>{t("Tu carrito está vacío")}</strong><button className="primary-button" type="button" onClick={() => setCartOpen(false)}>{t("Ir a la tienda")}</button></div>
            )}
          </aside>
        </div>
      )}
    </main>
  );
}
