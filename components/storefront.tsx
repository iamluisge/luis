"use client";

import { useCallback, useEffect, useMemo, useRef, useState, type ChangeEvent, type FormEvent } from "react";
import Image from "next/image";
import { categories, products, type Category, type Product, type ProductPhoto } from "@/app/data/products";
import AccountPanel from "@/components/account-panel";
import CancelledGate from "@/components/cancelled-gate";
import CancelledOrder from "@/components/cancelled-order";
import CartBenefits from "@/components/cart-benefits";
import DeliveryFields, { checkoutData, deliveryData, emptyDelivery } from "@/components/delivery-fields";
import DrawerHero, { DrawerPicks } from "@/components/drawer-hero";
import FavoritesPanel from "@/components/favorites-panel";
import Greeting from "@/components/greeting";
import ProblemReport from "@/components/problem-report";
import ProductReviews from "@/components/product-reviews";
import { Stars } from "@/components/stars";
import ReturnPolicy from "@/components/return-policy";
import ProductShelf, { ShelfCard } from "@/components/product-shelf";
import { CategoryTiles, Diagonal, HomeBanner, PromoBar } from "@/components/store-home";
import StoreFooter from "@/components/store-footer";
import StoreMenu from "@/components/store-menu";
import { reportBackground } from "@/lib/background-error";
import { bannerOf, isGender, storeSections, type StoreSection } from "@/lib/store-sections";
import { useRatings } from "@/lib/reviews";
import RemoveButton from "@/components/remove-button";
import Arriving from "@/components/arriving";
import { RejectedPayment } from "@/components/my-orders";
import UsedPayment from "@/components/used-payment";
import { prepareArrival } from "@/components/use-winky-voice";
import CartCountdown from "@/components/cart-countdown";
import CartWinky from "@/components/cart-winky";
import NewYear from "@/components/new-year";
import OfferNews from "@/components/offer-news";
import OrderSent from "@/components/order-sent";
import WinkyNews from "@/components/winky-news";
import WinkyStroll from "@/components/winky-stroll";
import type { StockAlert } from "@/lib/winky-news";
import CatalogTools, { applyView, initialView, sortFor, type CatalogView } from "@/components/catalog-tools";
import CardSlides from "@/components/card-slides";
import ColorCircle, { isSingleColor } from "@/components/color-circle";
import OneRow from "@/components/one-row";
import { usedVoucher } from "@/lib/payments";
import { compressPhoto } from "@/lib/photo";
import { daysSince, pesos, reminderDays, reservedUntil } from "@/lib/orders";
import { longDay } from "@/lib/calendar";
import { productLimit } from "@/lib/limits";
import { mergeProducts, mineChanged, sharedMoment, useLiveAccount, useLiveStore, useMineChanged } from "@/lib/live-store";
import { offerNames, type Promotion, type WholesaleOffers } from "@/lib/offers";
import { useCart } from "@/lib/use-cart";
import { useStoreHere } from "@/lib/use-store-here";
import { askOrderNotices } from "@/lib/ask-notices";
import { isStaffDevice, isStorePreview } from "@/lib/staff";
import { useCustomerPrices, wholesaleMinimum } from "@/lib/use-customer-prices";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import PhotoScan from "@/components/photo-scan";
import { WhatsAppChat } from "@/components/whatsapp-chat";
import { orderCharges, promotionMinimum, promotionPercent, rateFor, useDeliveryRates } from "@/lib/charges";
import CountryFlag from "@/components/country-flag";
import { chooseRegion, chosenRegion } from "@/lib/language";
import { isRegionCode, regionCodes, regions, translate, type Language, type RegionCode, type Translate } from "@/lib/i18n";

type CategoryFilter = Category | "Todo";

type ProductSelection = { color: string; design: string; size: string; photoIndex: number };

const formatPrice = (amount: number) =>
  pesos(amount, Number.isInteger(amount) ? 0 : 2);

function uniqueOptions(values: string[]) {
  return [...new Set(values.filter(Boolean))];
}

// Las fotos van por color; si el producto no viene por color, por diseño.
function photosFor(product: Product, { color, design }: { color: string; design: string }) {
  return (product.photos ?? [])
    .filter((photo) => photo.color === (color || design))
    .sort((first, second) => first.sort_order - second.sort_order);
}

function selectionFor(product: Product, requested?: Partial<ProductSelection>): ProductSelection {
  const variants = product.variants ?? [];
  const colors = uniqueOptions(variants.map((variant) => variant.color));
  const color = colors.includes(requested?.color ?? "") ? requested?.color ?? "" : colors.find((name) => name === product.cover) ?? colors[0] ?? "";
  const colorVariants = variants.filter((variant) => variant.color === color);
  const designs = uniqueOptions(colorVariants.map((variant) => variant.design));
  const design = designs.includes(requested?.design ?? "") ? requested?.design ?? "" : designs.find((name) => name === product.cover) ?? designs[0] ?? "";
  const designVariants = colorVariants.filter((variant) => variant.design === design);
  const sizes = uniqueOptions(designVariants.map((variant) => variant.size));
  const size = sizes.includes(requested?.size ?? "") ? requested?.size ?? "" : sizes[0] ?? "";
  const colorPhotos = photosFor(product, { color, design });
  const photoIndex = Math.min(requested?.photoIndex ?? 0, Math.max(0, colorPhotos.length - 1));
  return { color, design, size, photoIndex };
}

/** Los círculos de la tarjeta: los colores o, si no viene por color, los diseños que tienen foto. */
function cardOptions(product: Product) {
  const variants = product.variants ?? [];
  const colors = uniqueOptions(variants.map((variant) => variant.color));
  const kind = colors.length > 0 ? "color" as const : "design" as const;
  const names = kind === "color" ? colors : uniqueOptions(variants.map((variant) => variant.design));
  const options = names.flatMap((name) => {
    const [photo] = photosFor(product, { color: "", design: "", [kind]: name });
    return photo ? [{ kind, name, photo }] : [];
  });
  return options.length > 1 ? options : [];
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

const noProducts: Product[] = [];
const noOffers: WholesaleOffers = {};
const favoritesKey = "winkel-favorites";

/** "Agotado" solo si no queda ninguna unidad; "Reservado" si las que quedan están en carritos. */
function stateOf(variants: Product["variants"]): "" | "Reservado" | "Agotado" {
  if (!variants?.length || variants.some((variant) => variant.stock > 0)) return "";
  return variants.some((variant) => variant.reserved) ? "Reservado" : "Agotado";
}

const badgeStyles: Record<string, { style: string; icon?: string }> = {
  "Más vendido": { style: "is-hot", icon: "🔥" },
  "Se vende rápido": { style: "is-hot", icon: "⚡" },
  "En tendencia": { style: "is-dark", icon: "📈" },
  "Nuevo": { style: "is-dark", icon: "✨" },
  "Pocas unidades": { style: "is-low" },
  "Oferta": { style: "is-hot" },
  "Liquidación": { style: "is-hot" },
  "Combo": { style: "is-dark", icon: "🎁" },
};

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

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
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

const orderErrors: Record<string, string> = {
  VOUCHER_USED: usedVoucher,
  PRODUCT_LIMIT: "El máximo es de 24 unidades de un mismo producto por pedido.",
  SOLD_OUT_IN_CART: "Un artículo de tu carrito se agotó. Elimínalo para poder seguir.",
  OUT_OF_STOCK: "Ya no quedan tantas unidades de ese artículo. Revisa las cantidades de tu carrito.",
  PRODUCT_NOT_AVAILABLE: "Un artículo ya no está disponible. Lo quitamos de tu carrito.",
  BELOW_DEPOSIT: "Tu pedido no puede quedar por debajo de lo que ya abonaste. Comunícate con Winkel.",
  CART_EXPIRED: "Tu apartado venció y sus artículos volvieron a la tienda. Agrégalos otra vez.",
  INVALID_CHECKOUT: "Elige cómo recibir y pagar tu pedido.",
  INVALID_TRANSFER: "La parte por transferencia debe ser menor que el total.",
  VOUCHER_REQUIRED: "Agrega la foto del comprobante de la transferencia.",
  PRICE_CHANGED: "Un precio cambió. Revisa el total y haz el pedido otra vez.",
  CUSTOMER_CODE_CANCELLED: "Tu cuenta no tiene un código de cliente activo. Comunícate con Winkel para hacer pedidos.",
  CUSTOMER_REQUIRED: "Tu cuenta no tiene un código de cliente activo. Comunícate con Winkel para hacer pedidos.",
  CUSTOMER_DATA_INCOMPLETE: "Faltan datos en tu cuenta de cliente. Comunícate con Winkel para completarlos.",
};

const orderErrorText = (message: string) =>
  orderErrors[Object.keys(orderErrors).find((code) => message.includes(code)) ?? ""] ?? "No pudimos guardar los cambios. Inténtalo otra vez.";

/** El producto al que no le cambió nada sigue siendo el mismo objeto, y su tarjeta no se redibuja. */
function sameProducts(current: Product[] | null, next: Product[]) {
  if (!current) return next;
  const before = new Map(current.map((product) => [product.id, product]));
  const kept = next.map((product) => {
    const old = before.get(product.id);
    return old && JSON.stringify(old) === JSON.stringify(product) ? old : product;
  });
  return kept.length === current.length && kept.every((product, index) => product === current[index]) ? current : kept;
}

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

export default function Storefront() {
  const [activeCategory, setActiveCategory] = useState<CategoryFilter>("Todo");
  const [activeSection, setActiveSection] = useState(storeSections[0]);
  const [menuOpen, setMenuOpen] = useState(false);
  const closeMenu = useCallback(() => setMenuOpen(false), []);
  const [view, setView] = useState<CatalogView>(initialView);
  const [columns, setColumns] = useState<3 | 4>(4);
  const [search, setSearch] = useState("");
  const [favoriteProductIds, setFavoriteProductIds] = useState<Set<string>>(() => new Set());
  const [favoritesOpen, setFavoritesOpen] = useState(false);
  const [selectedRegion, setSelectedRegion] = useState<RegionCode>("do");
  const language = regions[selectedRegion].language;
  // Lo que escribe administración (nombres, descripciones, diseños y combos) no está en el diccionario.
  const [productTexts, setProductTexts] = useState<{ language: Language; texts: Record<string, string> }>({ language: "es", texts: {} });
  const t = useCallback<Translate>((text, values) => translate(language, productTexts.language === language && Object.hasOwn(productTexts.texts, text) ? productTexts.texts[text] : text, values), [language, productTexts]);
  const [regionMenuOpen, setRegionMenuOpen] = useState(false);
  const [publishedProducts, setPublishedProducts] = useState<Product[] | null>(null);
  const [selectionByProduct, setSelectionByProduct] = useState<Record<string, ProductSelection>>({});
  const [quickViewOpened, setQuickViewProduct] = useState<Product | null>(null);
  const [quickViewQuantity, setQuickViewQuantity] = useState(1);
  const [quickViewAdded, setQuickViewAdded] = useState<{ id: number; text: string } | null>(null);
  const [cartOpen, setCartOpen] = useState(false);
  const [accountOpen, setAccountOpen] = useState(false);
  const [delivery, setDelivery] = useState(emptyDelivery);
  const [orderError, setOrderError] = useState("");
  const [sendingOrder, setSendingOrder] = useState(false);
  /** En esta visita ya compró: Winky no le llora por el carrito vacío. */
  const [justBought, setJustBought] = useState(false);
  /** Las ofertas esperan a que pase el saludo de Año Nuevo. */
  const [newYearDone, setNewYearDone] = useState(false);
  const endNewYear = useCallback(() => setNewYearDone(true), []);
  /** Quiso agregar más de lo que se puede: se le dice por qué, en ese artículo, hasta que cambie la cantidad. */
  const [cartLimit, setCartLimit] = useState<{ key: string; quantity: number; full: boolean; times: number } | null>(null);
  const [placedOrder, setPlacedOrder] = useState<{ number: number; total: number; inReview: boolean; date: string | null } | null>(null);
  const [customerCode, setCustomerCode] = useState<string | null>(null);
  const [signedIn, setSignedIn] = useState(false);
  const [reminderSeen, setReminderSeen] = useState(false);
  const [stockAlerts, setStockAlerts] = useState<StockAlert[]>([]);
  const [alertError, setAlertError] = useState(false);
  const [catalogVersion, setCatalogVersion] = useState(0);
  const [promotions, setPromotions] = useState<Promotion[]>([]);
  const [photoPreview, setPhotoPreview] = useState<string | null>(null);
  const [photoSearchState, setPhotoSearchState] = useState<"idle" | "searching" | "results">("idle");
  const [photoMatches, setPhotoMatches] = useState<string[]>([]);
  const [exactPhotoMatches, setExactPhotoMatches] = useState<string[]>([]);
  const [photoSearchError, setPhotoSearchError] = useState("");
  const photoInputRef = useRef<HTMLInputElement>(null);
  const regionSelectorRef = useRef<HTMLDivElement>(null);
  const quickViewTriggerRef = useRef<HTMLButtonElement | null>(null);
  const quickViewCloseRef = useRef<HTMLButtonElement>(null);
  const ratings = useRatings();
  const openAccount = useCallback(() => setAccountOpen(true), []);
  const refreshCatalog = useCallback(() => setCatalogVersion((version) => version + 1), []);
  const closeAccount = useCallback(() => setAccountOpen(false), []);
  const toggleFavorite = (productId: string) => {
    setFavoriteProductIds((current) => {
      const next = new Set(current);
      if (next.has(productId)) next.delete(productId);
      else next.add(productId);
      window.localStorage.setItem(favoritesKey, JSON.stringify([...next]));
      return next;
    });
  };
  // Los favoritos se guardan en este navegador.
  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(favoritesKey) ?? "[]");
      if (Array.isArray(saved)) setFavoriteProductIds(new Set(saved.filter((id) => typeof id === "string")));
    } catch (error) {
      console.warn("No se pudieron leer los favoritos.", error);
    }
  }, []);
  const [wholesaleOffers, setWholesaleOffers] = useState<WholesaleOffers>(noOffers);
  // Los productos de ejemplo no se pueden pedir: solo salen mientras no haya ninguno real publicado.
  const catalog = publishedProducts === null ? noProducts : publishedProducts.length > 0 ? publishedProducts : products;
  const { cart, reserved, loaded: cartLoaded, firstAdds, soldOut, reduced, removeSoldOut, available, errorCode: cartError, saving: savingCart, setQuantity, setVariant, setBenefits, refresh: refreshCart, clear: clearCart } = useCart({
    customerCode,
    signedIn,
    ready: publishedProducts !== null,
    version: catalogVersion,
    isStoredCart,
    keyOf: (item) => cartLineKey(item.product_id, { ...item, photoIndex: 0 }),
    variantOf: (key) => {
      const line = parseCartLineKey(key);
      return catalog.find((product) => product.id === line?.productId)?.variants?.find((variant) =>
        variant.color === line?.color && variant.design === line.design && variant.size === line.size
      )?.id;
    },
  });
  // Lo que el cliente ya tiene apartado sigue contando como disponible para él.
  // El producto al que no le cambió nada sigue siendo el mismo objeto: su tarjeta no se redibuja.
  const pricedCatalog = useMemo(() => catalog.map((product) => {
    // A quien compra al por mayor le sale su oferta, que no siempre es la del detalle.
    const offer = wholesaleOffers[product.id];
    if (!offer) return product;
    const label = offerNames[offer.kind];
    return { ...product, offerPrice: Math.min(Number(offer.price), product.offerPrice ?? Infinity), offerKind: offer.kind, offerEndsAt: offer.ends_at ?? undefined, badges: [label, ...(product.badges ?? []).filter((badge) => badge !== label)] };
  }), [catalog, wholesaleOffers]);
  const availableProducts = useMemo(() => pricedCatalog.map((product) => product.variants?.some((variant) => (available[variant.id ?? ""] ?? variant.stock) !== variant.stock) ? {
    ...product,
    variants: product.variants.map((variant) => ({ ...variant, stock: available[variant.id ?? ""] ?? variant.stock })),
  } : product), [available, pricedCatalog]);
  const quickViewProduct = quickViewOpened && (availableProducts.find((product) => product.id === quickViewOpened.id) ?? quickViewOpened);

  /** Lee los productos que manda el sistema. Null si no se pudo; "age": los segundos que tiene esa copia. */
  const fetchProducts = useCallback(async (query: string) => {
    const response = await fetch(`/api/store-catalog${query}`, query.startsWith("?ahora") ? { cache: "no-store" } : undefined);
    const result: unknown = await response.json();
    if (!response.ok || !isRecord(result) || !Array.isArray(result.products)) {
      console.warn("No se pudieron cargar los productos publicados.", result);
      return null;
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
              id: typeof variant.id === "string" ? variant.id : undefined,
              color: variant.color,
              design: variant.design,
              size: variant.size,
              stock: variant.stock,
              reserved: variant.reserved === true,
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
            return [{
              color: photo.color,
              url: photo.url,
              sort_order: photo.sort_order,
              swatch: typeof photo.swatch === "string" && /^#[0-9a-f]{6}$/.test(photo.swatch) ? photo.swatch : undefined,
            }];
          })
        : [];
      return [{
        id: item.id,
        name: item.name,
        description: item.description,
        category: item.category as Category,
        gender: isGender(item.gender) ? item.gender : undefined,
        price: item.price,
        offerPrice: typeof item.offerPrice === "number" ? item.offerPrice : undefined,
        emoji: "📦",
        color: "sand",
        offerKind: item.offerKind === "clearance" ? "clearance" : "offer",
        offerEndsAt: typeof item.offerEndsAt === "string" ? item.offerEndsAt : undefined,
        badges: [
          typeof item.offerPrice === "number" && offerNames[item.offerKind === "clearance" ? "clearance" : "offer"],
          item.isLow === true && "Pocas unidades",
          item.isHot === true && "Más vendido",
          item.isFast === true && "Se vende rápido",
          item.isTrending === true && "En tendencia",
          item.isNew === true && "Nuevo",
        ].filter((badge) => badge !== false),
        variants,
        photos,
        cover: typeof item.cover === "string" ? item.cover : undefined,
      }];
    });
    return { products: dynamicProducts, age: Number(response.headers.get("age") ?? 0) };
  }, []);

  useEffect(() => {
    let active = true;
    /** "query": vacío, la última copia, que llega al instante. Devuelve si hace falta pedir la de ahora. */
    async function loadPublishedProducts(query: string) {
      const received = await fetchProducts(query).catch((error: unknown) => { console.error("Falló la carga de los productos publicados.", error); return null; });
      if (active && received) setPublishedProducts((current) => sameProducts(current, received.products));
      else if (active && query) setPublishedProducts((current) => current ?? []);
      return !received || received.age > 5 || received.products.length === 0;
    }

    if (catalogVersion > 0) void loadPublishedProducts(`?ahora=${Date.now()}`);
    else void loadPublishedProducts("").then((old) => { if (old && active) void loadPublishedProducts(`?v=${sharedMoment()}`); });
    return () => { active = false; };
  }, [catalogVersion, fetchProducts]);

  // Cada cambio de la tienda se ve al momento, sin recargar y sin perder lo que el cliente está haciendo.
  const [liveVersion, setLiveVersion] = useState(0);
  useLiveStore(async ({ ids, version }) => {
    const received = await fetchProducts(`?v=${version}${ids ? `&solo=${ids.toSorted().join()}` : ""}`);
    if (!received) return false;
    setPublishedProducts((current) => {
      if (!current || !ids) return sameProducts(current, received.products);
      // La portada se elige mirando toda la tienda: se queda la que tenía mientras siga existiendo.
      const fresh = received.products.map((product) => {
        const cover = current.find((old) => old.id === product.id)?.cover;
        return cover && product.photos?.some((photo) => photo.color === cover) ? { ...product, cover } : product;
      });
      return sameProducts(current, mergeProducts(current, ids, fresh));
    });
    setLiveVersion((live) => live + 1);
    refreshCart();
    return true;
  }, publishedProducts !== null);
  useMineChanged(() => { refreshCart(); setLiveVersion((live) => live + 1); });

  // Los combos de hoy. Sin ellos la tienda funciona igual.
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    void supabase.rpc("current_promotions").then(({ data, error }) => {
      if (error) console.warn("No se pudieron cargar los combos.", error);
      else if (active) setPromotions(data as Promotion[]);
    });
    return () => { active = false; };
  }, [catalogVersion, liveVersion]);

  // Los productos en el idioma elegido. Mientras llegan, o si fallan, se ven en español.
  const writtenTexts = useMemo(() => language === "es" ? "" : (publishedProducts ?? []).map((product) => `${product.name}|${product.description}`).join(), [language, publishedProducts]);
  useEffect(() => {
    if (!writtenTexts) return;
    let active = true;
    void fetch(`/api/product-translations?lang=${language}`).then(async (response) => {
      const result: unknown = await response.json();
      if (!response.ok || !isRecord(result) || !isRecord(result.translations)) throw new Error(`HTTP ${response.status}`);
      if (active) setProductTexts({ language, texts: result.translations as Record<string, string> });
    }).catch((error) => console.warn("No se pudieron traducir los productos.", error));
    return () => { active = false; };
  }, [language, writtenTexts]);

  // Los correos enlazan directo a un producto con ?producto=.
  useEffect(() => {
    if (!publishedProducts) return;
    const url = new URL(window.location.href);
    const linked = publishedProducts.find((product) => product.id === url.searchParams.get("producto"));
    if (!linked) return;
    url.searchParams.delete("producto");
    window.history.replaceState(null, "", url);
    setQuickViewProduct(linked);
  }, [publishedProducts]);

  useEffect(() => {
    const accountAction = new URLSearchParams(window.location.search).get("account");
    if (accountAction === "login" || accountAction === "verified" || accountAction === "recovery" || accountAction === "inactividad" || accountAction === "pausa") {
      setAccountOpen(true);
    }
  }, []);

  useEffect(() => {
    setSelectedRegion(chosenRegion());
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
    if (!photoPreview) return;
    return () => URL.revokeObjectURL(photoPreview);
  }, [photoPreview]);

  useEffect(() => {
    if (!quickViewOpened) return;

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
  }, [quickViewOpened]);

  // En la tienda solo salen las categorías que tienen algún producto.

  const visibleProducts = useMemo(() => {
    // Sin tildes y palabra por palabra: «domino madera» encuentra «Dominó de madera».
    const words = plain(search).split(/\s+/);
    return availableProducts.filter((product) => {
      const inCategory = activeCategory === "Todo" || product.category === activeCategory;
      if (!inCategory || !activeSection.includes(product)) return false;
      const text = plain([product.name, product.description, product.category].flatMap((part) => [part, t(part)]).join(" "));
      return words.every((word) => text.includes(word));
    });
  }, [activeCategory, activeSection, availableProducts, search, t]);

  const productsToDisplay = useMemo(() => {
    if (photoSearchState === "searching") return [];
    if (photoSearchState === "results") {
      // En el orden de la búsqueda: primero el mismo artículo y luego los parecidos.
      return photoMatches.flatMap((id) => availableProducts.find((product) => product.id === id) ?? []);
    }
    return visibleProducts;
  }, [availableProducts, photoMatches, photoSearchState, visibleProducts]);

  const cartLines = Object.entries(cart).flatMap(([key, quantity]) => {
    const selection = parseCartLineKey(key);
    if (!selection) return [];
    // La tienda puede agregarle al apartado algo que no está publicado en la web.
    const stored = reserved?.items.find((item) => item.product_id === selection.productId && item.color === selection.color && item.design === selection.design && item.size === selection.size);
    const product: Product | undefined = availableProducts.find((item) => item.id === selection.productId) ?? (stored && {
      id: stored.product_id, name: stored.product_name, description: "", category: "Hogar", price: Number(stored.unit_price), emoji: "📦", color: "sand",
      variants: [{ id: stored.variant_id, color: stored.color, design: stored.design, size: stored.size, stock: stored.available }],
    });
    return product ? [{ key, product, quantity, selection, price: stored && Number(stored.unit_price) }] : [];
  });
  const itemCount = cartLines.reduce((total, line) => total + line.quantity, 0);
  const unitsInCart = (productId: string) => cartLines.reduce((total, line) => total + (line.product.id === productId ? line.quantity : 0), 0);
  const { customer, customerCode: accountCode, signedIn: hasSession, userId, loading: pricesLoading, failed: pricesFailed, unitPrice } = useCustomerPrices(itemCount + (quickViewProduct ? quickViewQuantity : 0), catalogVersion + liveVersion);
  useLiveAccount(userId);
  useStoreHere(quickViewProduct ? "product" : cartOpen ? "cart" : favoritesOpen ? "favorites" : accountOpen ? hasSession ? "account" : "register"
    : search || photoSearchState !== "idle" ? "search" : activeSection === storeSections[0] ? "home" : "shop", userId);
  useEffect(() => {
    setCustomerCode(accountCode);
    setSignedIn(hasSession);
  }, [accountCode, hasSession]);
  useEffect(() => {
    // Mientras se recargan los precios se quedan las que había.
    if (!pricesLoading) setWholesaleOffers(customer?.offers ?? noOffers);
  }, [customer, pricesLoading]);
  /** El precio que sale tachado: en una oferta, al mayorista le sale su primer precio al por mayor. */
  const priceBefore = (product: Product, price: number) => {
    const first = Number(customer?.wholesale && customer.prices[product.id]?.[0]);
    return price === product.offerPrice && first > price ? first : product.price;
  };
  // Con el código cancelado no se puede hacer nada en la tienda: solo queda el cuadro de la alerta.
  const [codeCancelled, setCodeCancelled] = useState(false);
  const closeStore = useCallback(() => {
    setCodeCancelled(true);
    setAccountOpen(false);
    setCartOpen(false);
    setFavoritesOpen(false);
  }, []);
  useEffect(() => {
    if (!accountCode || codeCancelled) return;
    const look = async () => {
      if (document.visibilityState !== "visible") return;
      const { data } = await getSupabaseBrowserClient()!.rpc("my_code_status");
      if (data === "cancelled" || data === "permanent") closeStore();
    };
    // En el teléfono la página se queda guardada: al volver a ella también se mira.
    const back = () => void look();
    const timer = window.setInterval(back, 30_000);
    document.addEventListener("visibilitychange", back);
    window.addEventListener("pageshow", back);
    window.addEventListener(mineChanged, back);
    return () => {
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", back);
      window.removeEventListener("pageshow", back);
      window.removeEventListener(mineChanged, back);
    };
  }, [accountCode, closeStore, codeCancelled]);
  const loadStockAlerts = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("my_stock_alerts");
    if (error) reportBackground("No se pudieron cargar los avisos de disponibilidad.", error);
    else setStockAlerts(data as StockAlert[]);
  }, []);
  useEffect(() => {
    if (accountCode) void loadStockAlerts();
    else setStockAlerts([]);
  }, [accountCode, loadStockAlerts]);
  // Quien ya hizo un pedido conoce las condiciones del por mayor. "null": todavía no se sabe.
  const [hasOrdered, setHasOrdered] = useState<boolean | null>(null);
  useEffect(() => {
    setHasOrdered(null);
    if (!accountCode) return;
    let active = true;
    void getSupabaseBrowserClient()!.rpc("my_orders").then(({ data, error }) => {
      if (error) reportBackground("No se pudo saber si el cliente ya compró.", error);
      else if (active) setHasOrdered((data as { status: string }[]).some((order) => order.status !== "cancelled" && order.status !== "voided"));
    });
    return () => { active = false; };
  }, [accountCode, placedOrder]);
  const isFirstPurchase = !hasSession || (!pricesLoading && (!accountCode || hasOrdered === false));
  const arrivedAlerts = stockAlerts.filter((alert) => alert.stock > 0);
  // Lo que cuesta ahora cada producto del carrito de quien no ha entrado: Winky le dice si cambió desde que lo eligió.
  const cartProducts = Object.keys(cart).map((key) => parseCartLineKey(key)?.productId).join();
  const guestProducts = useMemo(() => signedIn || !publishedProducts?.length ? null : publishedProducts.filter((product) => cartProducts.split(",").includes(product.id))
    .map((product) => ({ id: product.id, name: product.name, price: Math.min(product.price, product.offerPrice ?? product.price), offer: product.offerPrice === undefined ? undefined : product.offerKind })), [cartProducts, publishedProducts, signedIn]);

  const longDate = (date: string) => new Intl.DateTimeFormat(language, { dateStyle: "long", timeZone: "America/Santo_Domingo" }).format(new Date(date));
  const cartPrice = (product: Product) => unitPrice(product, unitsInCart(product.id));
  const deliveryRates = useDeliveryRates(accountCode !== null);
  const shippingRate = accountCode && reserved ? rateFor(deliveryRates, delivery.other ? delivery.address : reserved) : null;
  // Con cuenta manda el apartado guardado en el sistema: sus precios, sus combos y lo que puso administración.
  const charges = reserved
    ? orderCharges(
      reserved.items.map((item) => ({ amount: item.unit_price * item.quantity, onOffer: item.on_offer })), shippingRate,
      { shipping: reserved.shipping_override, discount: reserved.discount_override },
      reserved.promotions.map((promotion) => ({ amount: promotion.amount, onOffer: reserved.items.some((item) => item.product_id === promotion.product_id && item.on_offer) })),
      reserved,
    )
    : orderCharges(cartLines.map(({ product, quantity }) => ({ amount: cartPrice(product) * quantity, onOffer: product.offerPrice !== undefined })), shippingRate);
  const promotionsOf = (productId: string) => promotions.filter((promotion) => promotion.products.includes(productId));
  const guestPromotions = reserved ? [] : promotions.filter((promotion) => cartLines.some((line) => promotion.products.includes(line.product.id)));
  // Cuándo llegaría si lo finaliza ahora.
  const [deliveryDate, setDeliveryDate] = useState<string | null>(null);
  const cartId = reserved?.id;
  const { province: otherProvince, municipality: otherMunicipality } = delivery.address;
  useEffect(() => {
    if (!cartId || (delivery.other && !otherMunicipality)) return setDeliveryDate(null);
    let active = true;
    void getSupabaseBrowserClient()!.rpc("my_delivery_date", delivery.other ? { p_province: otherProvince, p_municipality: otherMunicipality } : {}).then(({ data, error }) => {
      if (error) console.error("No se pudo calcular la fecha de entrega.", error);
      if (active) setDeliveryDate(error ? null : data as string | null);
    });
    return () => { active = false; };
  }, [cartId, delivery.other, otherMunicipality, otherProvince]);
  const deposit = reserved?.paid ?? 0;
  const credit = Math.max(0, Math.min(reserved?.credit ?? 0, Math.round((charges.total - deposit) * 100) / 100));
  const toPay = Math.max(0, Math.round((charges.total - deposit - credit) * 100) / 100);
  const quickViewSelection = quickViewProduct
    ? selectionFor(quickViewProduct, selectionByProduct[quickViewProduct.id])
    : null;
  const quickViewPrice = quickViewProduct
    ? unitPrice(quickViewProduct, unitsInCart(quickViewProduct.id) + quickViewQuantity)
    : 0;
  const quickViewVariants = quickViewProduct?.variants ?? [];
  const quickViewColors = uniqueOptions(quickViewVariants.map((variant) => variant.color));
  const prints = quickViewColors.filter((color) => !isSingleColor(color));
  const quickViewColorGroups = (prints.length === 0 || prints.length === quickViewColors.length
    ? [{ name: "Color", colors: quickViewColors }]
    : [{ name: "Lisos", colors: quickViewColors.filter((color) => !prints.includes(color)) }, { name: "Estampados", colors: prints }]
  ).filter((group) => group.colors.length > 0);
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
  const quickViewAllowed = quickViewProduct ? Math.max(0, productLimit - unitsInCart(quickViewProduct.id)) : 0;
  // Todo lo que queda está en carritos ajenos: no es "Agotado", puede volver.
  const quickViewReserved = quickViewVariant?.stock === 0 && quickViewVariant.reserved === true;
  const quickViewUnavailable = quickViewVariant?.id !== undefined && quickViewVariant.stock === 0;
  const quickViewWaiting = stockAlerts.some((alert) => alert.variant_id === quickViewVariant?.id);
  const quickViewCanAdd = quickViewProduct !== null &&
    quickViewQuantity <= quickViewAllowed &&
    quickViewSelection !== null &&
    (quickViewRemainingStock === undefined || quickViewRemainingStock >= quickViewQuantity);
  const quickViewPhotos = quickViewProduct && quickViewSelection
    ? photosFor(quickViewProduct, quickViewSelection)
    : [];
  const quickViewImage = quickViewPhotos[quickViewSelection?.photoIndex ?? 0]?.url ??
    (quickViewProduct ? productPhotos[quickViewProduct.id] : undefined);

  // Un circulito con la foto de cada diseño. Si alguno no tiene la suya, porque las fotos van por color, se escriben los nombres.
  const designUrls = quickViewProduct && quickViewSelection ? quickViewDesigns.map((design) => photosFor(quickViewProduct, { color: quickViewSelection.color, design })[0]?.url ?? "") : [];
  const designPhotos = designUrls.every(Boolean) && new Set(designUrls).size === designUrls.length ? designUrls : null;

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
    setActiveSection(storeSections[0]);

    try {
      const image = await compressPhoto(file);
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
      )];
      setPhotoMatches(matches);
      setExactPhotoMatches(Array.isArray(result.exactIds) ? matches.filter((id) => (result.exactIds as unknown[]).includes(id)) : []);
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
    setOrderError("");
    const key = cartLineKey(product.id, selection);
    const quantity = (cart[key] ?? 0) + delta;
    const selectedVariant = (product.variants ?? []).find((variant) =>
      variant.color === selection.color &&
      variant.design === selection.design &&
      variant.size === selection.size
    );
    const full = unitsInCart(product.id) + delta > productLimit;
    if (delta > 0 && (full || (selectedVariant && quantity > selectedVariant.stock))) {
      setCartLimit((last) => ({ key, quantity: cart[key] ?? 0, full, times: (last?.times ?? 0) + 1 }));
      return;
    }
    setCartLimit(null);
    setQuantity(key, quantity);
  }

  function updateProductSelection(product: Product, selection: Partial<ProductSelection>) {
    setSelectionByProduct((current) => ({ ...current, [product.id]: selectionFor(product, selection) }));
  }

  /** Abre la ficha desde la foto, en el color o diseño que esté pasando por ella. */
  function openFromPhoto(product: Product, kind: "color" | "design" | undefined, see: HTMLButtonElement) {
    const name = see.parentElement?.querySelector<HTMLElement>("[data-shown]")?.dataset.shown;
    if (kind && name) updateProductSelection(product, { [kind]: name });
    openQuickView(product, see);
  }

  function openQuickView(product: Product, trigger: HTMLButtonElement) {
    quickViewTriggerRef.current = trigger;
    setQuickViewQuantity(1);
    setQuickViewAdded(null);
    setQuickViewProduct(product);
  }

  const cardActions = useRef({ toggleFavorite, openFromPhoto, openQuickView, updateProductSelection });
  cardActions.current = { toggleFavorite, openFromPhoto, openQuickView, updateProductSelection };

  function updateQuickViewSelection(selection: Partial<ProductSelection>) {
    if (!quickViewProduct || !quickViewSelection) return;
    updateProductSelection(quickViewProduct, { ...quickViewSelection, ...selection });
    setQuickViewQuantity(1);
  }

  function addQuickViewToCart() {
    if (!quickViewProduct || !quickViewSelection || !quickViewCanAdd) return;
    changeSelectedQuantity(quickViewProduct, quickViewQuantity, quickViewSelection);
    // La ventana se queda abierta para que el cliente pueda añadir otro color, diseño o talla.
    const option = [quickViewSelection.color, quickViewSelection.design, quickViewSelection.size].filter(Boolean).join(" · ") || quickViewProduct.name;
    setQuickViewAdded((current) => ({ id: (current?.id ?? 0) + 1, text: `${quickViewQuantity} × ${option}` }));
    setQuickViewQuantity(1);
  }

  function pickOf(product: Product) {
    const selection = selectionFor(product, selectionByProduct[product.id]);
    return {
      product,
      photo: (photosFor(product, selection)[0] ?? product.photos?.[0])?.url ?? productPhotos[product.id],
      price: formatPrice(unitPrice(product, 1)),
    };
  }
  /** Lo que todavía no está en la bolsa ni en favoritos, empezando por lo que hay disponible. */
  const picks = availableProducts
    .filter((product) => !favoriteProductIds.has(product.id) && !cartLines.some((line) => line.product.id === product.id) && stateOf(product.variants) === "")
    .slice(0, 6).map(pickOf);

  const favorites = availableProducts.filter((product) => favoriteProductIds.has(product.id)).map((product) => {
    const waitingFor = new Set(stockAlerts.map((alert) => alert.variant_id));
    return {
      ...pickOf(product),
      state: stateOf(product.variants),
      waiting: (product.variants ?? []).every((variant) => waitingFor.has(variant.id ?? "")),
    };
  });

  async function askStockAlert(variants: Product["variants"]) {
    const ids = (variants ?? []).flatMap((variant) => variant.id && variant.stock === 0 ? [variant.id] : []);
    if (ids.length === 0) return;
    if (!customerCode) {
      setFavoritesOpen(false);
      return openAccount();
    }
    setAlertError(false);
    const { error } = await getSupabaseBrowserClient()!.rpc("request_stock_alert", { p_variants: ids });
    if (error) {
      console.error("No se pudo pedir el aviso.", error);
      setAlertError(true);
      return;
    }
    await loadStockAlerts();
  }

  async function closeStockAlerts(seen: StockAlert[]) {
    setStockAlerts((current) => current.filter((alert) => !seen.includes(alert)));
    const { error } = await getSupabaseBrowserClient()!.rpc("dismiss_stock_alerts", { p_alerts: seen.map((alert) => alert.id) });
    if (error) console.error("No se pudieron cerrar los avisos.", error);
  }

  function seeArrived(alert: StockAlert) {
    void closeStockAlerts(arrivedAlerts.filter((item) => item.product_id === alert.product_id));
    const product = availableProducts.find((item) => item.id === alert.product_id);
    if (!product) return;
    updateProductSelection(product, { color: alert.color, design: alert.design, size: alert.size, photoIndex: 0 });
    showProduct(product);
  }

  function showProduct(product: Product) {
    setQuickViewQuantity(1);
    setQuickViewAdded(null);
    setAlertError(false);
    setQuickViewProduct(product);
  }

  function backToCart() {
    setAccountOpen(false);
    setQuickViewProduct(null);
    setFavoritesOpen(false);
    setCartOpen(true);
  }

  function openCartFromQuickView() {
    setQuickViewProduct(null);
    setCartOpen(true);
  }

  // Winky queda lista antes de que haga falta: al poner lo primero o al finalizar el pedido sale en ese momento.
  const nextArrival = cartOpen && itemCount > 0 ? (hasSession ? "fiesta" : null) : quickViewOpened && itemCount === 0 ? "carrito" : null;
  useEffect(() => {
    if (nextArrival) prepareArrival(nextArrival).catch((error: unknown) => console.warn("No se pudo preparar a Winky.", error));
  }, [nextArrival]);

  async function sendOrder(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !reserved || sendingOrder || savingCart || pricesLoading) return;
    setOrderError("");
    setSendingOrder(true);
    let checkout;
    try {
      checkout = await checkoutData(delivery, toPay);
    } catch (error) {
      setSendingOrder(false);
      setOrderError(error instanceof Error ? error.message : "No se pudo subir la foto del comprobante. Inténtalo otra vez.");
      return;
    }
    const { data, error } = await supabase.rpc("confirm_order", {
      p_order: reserved.id,
      p_total: charges.total,
      p_note: delivery.note,
      p_checkout: checkout,
      p_delivery: deliveryData(delivery),
    });
    setSendingOrder(false);
    if (error) {
      console.error("No se pudo hacer el pedido.", error);
      setOrderError(orderErrorText(error.message));
      setCatalogVersion((version) => version + 1);
      return;
    }
    void askOrderNotices();
    setPlacedOrder({ number: Number(data), total: charges.total, inReview: delivery.method === "agency", date: delivery.method === "delivery" ? deliveryDate : null });
    setJustBought(true);
    clearCart();
    setDelivery(emptyDelivery);
    setCatalogVersion((version) => version + 1);
  }

  // Quiso apartar más y tiene algo agotado: se le enseña qué debe eliminar.
  useEffect(() => { if (cartError.includes("SOLD_OUT_IN_CART")) { setQuickViewProduct(null); setCartOpen(true); } }, [cartError]);
  // Al abrir el carrito se mira otra vez, por si algo se agotó mientras tanto.
  useEffect(() => { if (cartOpen && accountCode) refreshCatalog(); }, [accountCode, cartOpen, refreshCatalog]);
  // Eliminado lo último agotado, se aparta lo que quedó esperando.
  const hadSoldOut = useRef(false);
  useEffect(() => {
    if (hadSoldOut.current && soldOut.length === 0) refreshCatalog();
    hadSoldOut.current = soldOut.length > 0;
  }, [refreshCatalog, soldOut.length]);

  function closeCart() {
    setCartOpen(false);
    setPlacedOrder(null);
    setOrderError("");
  }

  // En la búsqueda por foto manda el parecido: no se ordena ni se filtra.
  const shownProducts = useMemo(() => photoSearchState === "idle" ? applyView(productsToDisplay, view, (product) => unitPrice(product, 1), t) : productsToDisplay, [photoSearchState, productsToDisplay, t, unitPrice, view]);

  // Como mucho dos, para que no tapen la foto.
  const badgesOf = (product: Product) => {
    const state = stateOf(product.variants);
    return state ? [state] : [...(product.badges ?? []), ...(promotionsOf(product.id).length > 0 ? ["Combo"] : [])].slice(0, 2);
  };

  /** El buscador es de toda la tienda: al escribir se sale de la categoría en la que estaba y se quitan los filtros. */
  function searchStore(text: string) {
    if (text.trim()) chooseSection(storeSections[0]);
    else clearPhotoSearch();
    setSearch(text);
  }

  function chooseSection(section: StoreSection, category?: Category) {
    setActiveSection(section);
    setView({ ...initialView, sort: sortFor(view.sort, section === storeSections[0]) });
    setActiveCategory(category ?? "Todo");
    setSearch("");
    clearPhotoSearch();
  }

  const atHome = activeSection === storeSections[0] && !search && photoSearchState === "idle";
  const sectionBanner = search || photoSearchState !== "idle" ? undefined : bannerOf(activeSection, activeCategory);
  const bestSellers = availableProducts.filter((product) => product.badges?.includes("Más vendido")).slice(0, 5);

  /** La tarjeta con todo lo que usa. Lo que hacen sus botones se busca en "cardActions" al pulsarlos, para que no dependa de cuándo se dibujó. */
  const shelfCard = (product: Product, best = false) => (
    <ShelfCard
      key={product.id}
      uses={[product, best, selectionByProduct[product.id], favoriteProductIds.has(product.id), ratings[product.id], promotions, unitPrice, t, photoSearchState === "results" && exactPhotoMatches.includes(product.id)]}
      draw={() => productCard(product, best)}
    />
  );

  /** "best": la tarjeta de «Lo más vendido», solo con la foto, el nombre y el precio. */
  function productCard(product: Product, best = false) {
    const selection = selectionFor(product, selectionByProduct[product.id] ?? {});
    const colorPhotos = photosFor(product, selection);
    const selectedPhoto = colorPhotos[selection.photoIndex];
    const productImage = selectedPhoto?.url ?? productPhotos[product.id];
    const options = cardOptions(product);
    // Al pasar el mouse por la foto van saliendo todos, empezando por el que ya se ve.
    const first = Math.max(0, options.findIndex(({ kind, name }) => selection[kind] === name));
    const slides = [...options.slice(first), ...options.slice(0, first)].map(({ name, photo }) => ({ name, url: photo.url }));
    const price = unitPrice(product, 1);

    return (
      <article className="product-card" key={product.id}>
        {/* Toda la foto abre la ficha; con el teclado se entra por el botón «Ver». */}
        <div className="product-art" onClick={(event) => {
          if ((event.target as HTMLElement).closest("button")) return;
          const see = event.currentTarget.querySelector<HTMLButtonElement>(".card-see");
          if (see) cardActions.current.openFromPhoto(product, options[0]?.kind, see);
        }}>
          {productImage
            ? <Image src={productImage} alt={[product.name, selection.color].filter(Boolean).map((text) => t(text)).join(", ")} fill sizes="(max-width: 760px) 28vw, 25vw" loading={best ? "lazy" : "eager"} />
            : <span className="product-emoji">{product.emoji}</span>}
          {slides.length > 1 && <CardSlides key={slides[0].name} slides={slides} />}
          {photoSearchState === "results" && exactPhotoMatches.includes(product.id)
            ? <span className="product-badge is-exact">{t("El mismo artículo")}</span>
            : !best && <div className="product-badges">{badgesOf(product).map((badge) => <span className={`product-badge ${badgeStyles[badge]?.style ?? ""}`} key={badge}>{badgeStyles[badge]?.icon && <span aria-hidden="true">{badgeStyles[badge].icon}</span>}{t(badge)}</span>)}</div>}
          <button
            className={`product-favorite-button${favoriteProductIds.has(product.id) ? " is-favorite" : ""}`}
            type="button"
            aria-label={t(favoriteProductIds.has(product.id) ? "Quitar {name} de favoritos" : "Añadir {name} a favoritos", { name: t(product.name) })}
            aria-pressed={favoriteProductIds.has(product.id)}
            onClick={() => cardActions.current.toggleFavorite(product.id)}
          >
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" /></svg>
          </button>
          <button className="card-see" type="button" aria-label={t("Ver {name}", { name: t(product.name) })} onClick={(event) => cardActions.current.openFromPhoto(product, options[0]?.kind, event.currentTarget)}><svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7" /><path d="m21 21-5.5-5.5M10.5 7.5v6M7.5 10.5h6" /></svg>{t("Ver")}</button>
        </div>
        <div className="product-info">
          <div className="product-title-row"><h3>{t(product.name)}</h3></div>
          {ratings[product.id] && <span className="card-rating"><Stars value={ratings[product.id].average} label={t("{value} de 5 estrellas", { value: ratings[product.id].average })} /> {ratings[product.id].average.toFixed(1)} <small>({ratings[product.id].count})</small></span>}
          <strong className={`product-price${price < product.price ? " is-lower" : ""}`}>{price < product.price && <><del>{formatPrice(priceBefore(product, price))}</del> </>}{formatPrice(price)}</strong>
          {/* El mayorista paga siempre el más bajo: el suyo o el de la oferta. */}
          {customer?.wholesale && price < product.price && <small className="product-price-kind">{t(price === product.offerPrice ? "Precio de oferta" : "Precio al por mayor")}</small>}
          {/* Van debajo del precio para que los nombres queden a la misma altura. */}
          {!best && options.length > 0 && (
            <OneRow label={t(options[0].kind === "color" ? "Color" : "Diseño")} count={options.length}>{(shown) => <>
              {/* El elegido siempre se ve, aunque sea de los que no caben. */}
              {options.filter((_, index) => index < shown - (first >= shown ? 1 : 0) || index === first).map(({ kind, name, photo }) => (
                <button key={name} type="button" aria-label={t(name)} title={t(name)} aria-pressed={selection[kind] === name} onClick={() => cardActions.current.updateProductSelection(product, { [kind]: name })}>
                  {kind === "color"
                    ? <ColorCircle name={name} photo={photo.url} swatch={photo.swatch} />
                    : <span className="design-sample"><Image src={photo.url} alt="" width={48} height={48} /></span>}
                </button>
              ))}
              {options.length > shown && <button className="card-options-more" type="button" aria-label={t("Ver {count} más", { count: options.length - shown })} onClick={(event) => cardActions.current.openQuickView(product, event.currentTarget)}>+{options.length - shown}</button>}
            </>}</OneRow>
          )}
        </div>
      </article>
    );
  }

  const promoTexts = [
    t("Órdenes desde {minimum}: envío GRATIS + {percent}% de descuento", { minimum: formatPrice(promotionMinimum), percent: promotionPercent }),
    t("En productos sin oferta"),
  ];

  if (codeCancelled) return <CancelledGate onEnter={() => window.location.replace("/")} t={t} />;

  return (
    <main className="futuro">
      <svg width="0" height="0" style={{ position: "absolute" }} aria-hidden="true"><linearGradient id="rosa-cian" x1="0" y1="0" x2="1" y2="1"><stop offset=".15" stopColor="#ff2fd0" /><stop offset=".85" stopColor="#00d5f5" /></linearGradient></svg>
      <PromoBar texts={promoTexts} />
      <header className="site-header">
        <button className="header-icon menu-button" type="button" aria-label={t("Abrir el menú")} onClick={() => setMenuOpen(true)}>
          <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 7h18M3 12h12M3 17h18" /></svg>
        </button>
        <div className="header-search">
          <div className="search-tools">
            <label className="search-box">
              <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="11" cy="11" r="7" /><path d="m16 16 4 4" /></svg>
              <input
                aria-label={t("Buscar productos")}
                placeholder={t("¿Qué estás buscando?")}
                value={search}
                onChange={(event) => searchStore(event.target.value)}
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
              aria-label={t("Tomar o subir una foto del artículo")}
              onChange={handlePhotoSelection}
            />
          </div>
        </div>
        {/* Se carga de nuevo para salir de cualquier búsqueda o categoría. El personal sigue viendo la tienda. */}
        {/* eslint-disable-next-line @next/next/no-html-link-for-pages */}
        <a className="wordmark" href="/" aria-label={t("Winkel, inicio")} onClick={(event) => { if (isStorePreview()) event.currentTarget.href = "/?ver=tienda"; }}>
          <Image className="brand-logo" src="/winkel-logo.svg" alt="winkel" width={680} height={220} priority />
        </a>
        <div className="header-actions">
          <button className="header-icon account-button" type="button" aria-label={t("Mi cuenta")} title={t("Mi cuenta")} onClick={openAccount}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="8" r="3" /><path d="M5.5 20c.8-4 3-6 6.5-6s5.7 2 6.5 6" /></svg>
          </button>
          <button className="header-icon favorites-button" type="button" aria-label={`${t("Favoritos")} (${favorites.length})`} title={t("Favoritos")} onClick={() => { setAlertError(false); setFavoritesOpen(true); }}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20.8 4.6a5.5 5.5 0 0 0-7.8 0L12 5.7l-1.1-1.1a5.5 5.5 0 0 0-7.8 7.8l1.1 1.1L12 21l7.8-7.5 1.1-1.1a5.5 5.5 0 0 0-.1-7.8Z" /></svg>
          </button>
          <button className={`header-icon cart-button${itemCount > 0 ? " has-items" : ""}`} type="button" aria-label={t("Abrir carrito, {count} artículos", { count: itemCount })} onClick={() => setCartOpen(true)}>
            <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M5 8h14l-1 13H6L5 8Z" /><path d="M9 8V6a3 3 0 0 1 6 0v2" /></svg>
            {itemCount > 0 && <span key={itemCount} className="cart-count">{itemCount}</span>}
          </button>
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
                      chooseRegion(region);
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
        </div>
      </header>
      <StoreMenu
        products={availableProducts}
        active={activeSection}
        onChoose={chooseSection}
        pickOf={pickOf}
        onSee={showProduct}
        mobileOpen={menuOpen}
        onOpenMobile={() => setMenuOpen(true)}
        onCloseMobile={closeMenu}
        t={t}
      />
      {customerCode && <Arriving t={t} />}

      {atHome && (
        <>
          <HomeBanner
            photos={availableProducts.flatMap((product) => pickOf(product).photo ?? [])}
            promotion={t("Envío gratis desde {minimum} + {percent}% de descuento", { minimum: formatPrice(promotionMinimum), percent: promotionPercent })}
            onExplore={() => document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" })}
            onPhoto={() => photoInputRef.current?.click()}
            t={t}
          />
          <CategoryTiles products={availableProducts} onChoose={(section) => chooseSection(section)} t={t} />
          {bestSellers.length > 0 && (
            <section className="home-section" aria-labelledby="best-title">
              <header>
                <h2 id="best-title"><span aria-hidden="true">🔥</span> {t("Lo más vendido")}</h2>
                <button className="home-see-all" type="button" onClick={() => { setView({ ...initialView, sort: "Más vendidos" }); document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" }); }}>{t("Ver todo")} <Diagonal /></button>
              </header>
              <div className="product-grid is-best">{bestSellers.map((product) => shelfCard(product, true))}</div>
            </section>
          )}
        </>
      )}

      {!atHome && sectionBanner && <div className="section-banner" key={sectionBanner}><Image src={sectionBanner} alt={t(activeCategory === "Todo" ? activeSection.name : activeCategory)} width={2040} height={533} priority quality={90} sizes="(max-width: 760px) 900px, 100vw" /></div>}

      <section className="catalog" id="catalogo">
        {photoSearchState === "idle" && (
          <CatalogTools
            count={shownProducts.length}
            view={view}
            onChange={setView}
            category={activeCategory}
            onCategory={(category) => setActiveCategory(category as CategoryFilter)}
            columns={columns}
            onColumns={setColumns}
            t={t}
          />
        )}

        {promotions.length > 0 && photoSearchState === "idle" && !search && (
          <ul className="promo-strip" aria-label={t("Combos de hoy")}>
            {promotions.map((promotion) => {
              const product = availableProducts.find((item) => promotion.products.includes(item.id));
              return product && <li key={promotion.id}><button type="button" onClick={(event) => openQuickView(product, event.currentTarget)}><span aria-hidden="true">🎁</span> <strong>{t(promotion.name)}</strong>{promotion.ends_at && <small>{t("Hasta el {date}", { date: longDate(promotion.ends_at) })}</small>}</button></li>;
            })}
          </ul>
        )}

        {photoPreview && photoSearchState === "searching" && <PhotoScan src={photoPreview} note={t("La foto se envía a OpenAI para analizarla. Winkel no la guarda; OpenAI aplica sus propias políticas de retención.")} t={t} onCancel={clearPhotoSearch} />}
        {photoPreview && photoSearchState !== "searching" && (
          <div className="photo-search-panel" aria-live="polite">
            <Image className="photo-search-preview" src={photoPreview} alt={t("Foto elegida para buscar artículos")} width={88} height={88} unoptimized />
            <div className="photo-search-copy">
              <span className="eyebrow">{t("BÚSQUEDA VISUAL")}</span>
              <strong>
                {t(photoSearchState === "results" ? "Artículos que coinciden o se parecen" : "No pudimos buscar esta foto")}
              </strong>
              <p>
                {photoSearchState === "results"
                    ? t(exactPhotoMatches.length > 0 ? "Encontramos el mismo artículo." : photoMatches.length > 0 ? "Encontramos estas opciones en la tienda." : "Por ahora no tenemos ese artículo ni uno parecido.")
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
        ) : shownProducts.length > 0 ? (
          <ProductShelf className={`product-grid${columns === 3 ? " is-large" : ""}`} items={shownProducts} view={JSON.stringify([activeSection.name, activeCategory, search, photoPreview, view])} draw={(product) => shelfCard(product)} />
        ) : photoSearchState === "searching" ? null : publishedProducts === null ? <p>{t("Cargando…")}</p> : (
          <div className="empty-search"><strong>{t(visibleProducts.length > 0 ? "Ningún artículo cumple esos filtros" : search.trim() ? "No encontramos ese producto" : "Pronto tendremos artículos aquí")}</strong><button type="button" onClick={() => chooseSection(storeSections[0])}>{t("Ver todos")}</button></div>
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
              <strong className={`quick-view-price${quickViewPrice < quickViewProduct.price ? " is-lower" : ""}`}>{quickViewPrice < quickViewProduct.price && <del>{formatPrice(priceBefore(quickViewProduct, quickViewPrice))}</del>} {formatPrice(quickViewPrice)}</strong>
              {ratings[quickViewProduct.id] && <span className="card-rating"><Stars value={ratings[quickViewProduct.id].average} label={t("{value} de 5 estrellas", { value: ratings[quickViewProduct.id].average })} /> {ratings[quickViewProduct.id].average.toFixed(1)} <small>({ratings[quickViewProduct.id].count})</small></span>}
              {customer?.wholesale
                ? <p className="cart-price-note is-active" role="status">✓ {t("Precio al por mayor")}</p>
                : isFirstPurchase && customer?.price_type !== "retail" && <p className="cart-price-note">{t("Desde {count} artículos, iguales o distintos, todo te sale al por mayor.", { count: wholesaleMinimum })}</p>}
              {quickViewProduct.offerEndsAt && <p className="cart-price-note is-active">{t("Oferta válida hasta el {date}.", { date: longDate(quickViewProduct.offerEndsAt) })}</p>}
              {promotionsOf(quickViewProduct.id).map((promotion) => <p className="cart-price-note is-active" key={promotion.id}><span aria-hidden="true">🎁</span> {t(promotion.name)}</p>)}
              <p className="quick-view-description">{t(quickViewProduct.description)}</p>

              {quickViewColorGroups.map(({ name, colors }) => (
                <fieldset className="quick-view-option" key={name}>
                  <legend>{t(name)}: <strong>{colors.includes(quickViewSelection.color) && t(quickViewSelection.color)}</strong></legend>
                  <div className="quick-view-choices color-choices">
                    {colors.map((color) => {
                      const [photo] = photosFor(quickViewProduct, { color, design: "" });
                      const state = stateOf(quickViewVariants.filter((variant) => variant.color === color));
                      return (
                        <button
                          className={`${quickViewSelection.color === color ? "selected" : ""}${state === "Agotado" ? " is-out" : ""}`}
                          key={color}
                          type="button"
                          aria-pressed={quickViewSelection.color === color}
                          aria-label={state ? `${t(color)}: ${t(state)}` : t(color)}
                          title={state ? `${t(color)}: ${t(state)}` : t(color)}
                          onClick={() => updateQuickViewSelection({ color, photoIndex: 0 })}
                        >
                          <ColorCircle name={color} photo={photo?.url} swatch={photo?.swatch} />
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              ))}

              {quickViewDesigns.length > 0 && (
                <fieldset className="quick-view-option">
                  <legend>{!/^diseño/i.test(quickViewSelection.design) && `${t("Diseño")}: `}<strong>{t(quickViewSelection.design)}</strong></legend>
                  <div className={`quick-view-choices${designPhotos ? " color-choices design-choices" : ""}`}>
                    {quickViewDesigns.map((design, index) => {
                      const state = stateOf(quickViewColorVariants.filter((variant) => variant.design === design));
                      return (
                        <button
                          className={`${quickViewSelection.design === design ? "selected" : ""}${state === "Agotado" ? " is-out" : ""}`}
                          key={design}
                          type="button"
                          aria-pressed={quickViewSelection.design === design}
                          aria-label={state ? `${t(design)}: ${t(state)}` : t(design)}
                          title={state ? `${t(design)}: ${t(state)}` : t(design)}
                          onClick={() => updateQuickViewSelection({ design, size: "", ...(quickViewSelection.color ? {} : { photoIndex: 0 }) })}
                        >
                          {designPhotos ? <span className="design-sample"><Image src={designPhotos[index]} alt="" width={96} height={96} /></span> : t(design)}
                        </button>
                      );
                    })}
                  </div>
                </fieldset>
              )}

              {quickViewSizes.length > 0 && (
                <fieldset className="quick-view-option">
                  <legend>{t("Talla")}: <strong>{quickViewSelection.size}</strong></legend>
                  <div className="quick-view-choices size-choices">
                    {quickViewSizes.map((size) => {
                      const variant = quickViewDesignVariants.find((item) => item.size === size);
                      return (
                        <button
                          className={`${quickViewSelection.size === size ? "selected" : ""}${variant && stateOf([variant]) === "Agotado" ? " is-out" : ""}`}
                          key={size}
                          type="button"
                          aria-pressed={quickViewSelection.size === size}
                          disabled={!variant}
                          onClick={() => updateQuickViewSelection({ size })}
                        >
                          {size}
                        </button>
                      );
                    })}
                  </div>
                  {quickViewVariant && stateOf([quickViewVariant]) === "Agotado" && (
                    <p className="size-out">{t("¿Talla agotada?")} <button type="button" onClick={() => { setQuickViewProduct(null); setActiveSection(storeSections[0]); setSearch(""); clearPhotoSearch(); setView({ ...initialView, sizes: [quickViewSelection.size], stock: "in" }); setActiveCategory(quickViewProduct.category); }}>{t("Ver artículos parecidos en esa talla")}</button></p>
                  )}
                </fieldset>
              )}

              <div className="quick-view-purchase">
                <div className="quick-view-stock" aria-live="polite">
                  {quickViewVariant
                    ? quickViewRemainingStock
                      ? t("{count} disponible(s)", { count: quickViewRemainingStock })
                      : t(quickViewReserved ? "Reservado por otro cliente. Si se libera, volverá a estar disponible." : quickViewVariant.stock > 0 ? "Ya tienes en tu carrito todas las unidades disponibles." : "Agotado")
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
                      disabled={quickViewQuantity >= Math.min(quickViewRemainingStock ?? productLimit, quickViewAllowed)}
                      onClick={() => setQuickViewQuantity((quantity) => quantity + 1)}
                    >
                      +
                    </button>
                  </div>
                </div>
                {quickViewUnavailable ? (
                  <>
                    <button className="product-add-button quick-view-add" type="button" disabled={quickViewWaiting} onClick={() => void askStockAlert([quickViewVariant])}>
                      {t(quickViewWaiting ? (quickViewReserved ? "✓ Te avisaremos cuando vuelva" : "✓ En tu lista de deseos") : quickViewReserved ? "Notificarme cuando esté disponible" : "Agregar a mi lista de deseos")}
                    </button>
                    <p className="cart-price-note">{t(customerCode ? "Winky te avisará en cuanto vuelva a estar disponible." : "Entra a tu cuenta para que podamos avisarte cuando vuelva.")}</p>
                    {alertError && <p className="cart-price-note is-error" role="alert">{t("No pudimos guardar tu aviso. Inténtalo otra vez.")}</p>}
                  </>
                ) : <button className="product-add-button quick-view-add" type="button" disabled={!quickViewCanAdd} onClick={addQuickViewToCart}>
                  {quickViewCanAdd
                    ? t("Añadir al carrito · {price}", { price: formatPrice(quickViewPrice * quickViewQuantity) })
                    : t(quickViewAllowed === 0 ? "Ya tienes el máximo de {count}" : "Sin existencias disponibles", { count: productLimit })}
                </button>}
                {quickViewAllowed <= quickViewQuantity && !quickViewUnavailable && <p className="cart-price-note">{t("El máximo es de {count} unidades de un mismo producto por pedido.", { count: productLimit })}</p>}
                <div aria-live="polite">
                  {quickViewAdded && (
                    <div className="quick-view-added" key={quickViewAdded.id}>
                      <span>✓ {t("Añadido al carrito")}: <strong>{quickViewAdded.text}</strong></span>
                      <button type="button" onClick={openCartFromQuickView}>{t("Ver carrito")} ({itemCount})</button>
                    </div>
                  )}
                </div>
              </div>
              <ProductReviews productId={quickViewProduct.id} rating={ratings[quickViewProduct.id]} signedIn={hasSession} t={t} />
            </div>
          </section>
        </div>
      )}

      <AccountPanel open={accountOpen} onClose={closeAccount} onOpen={openAccount} onActivated={refreshCatalog} onCancelled={closeStore} onBackToCart={itemCount > 0 ? backToCart : undefined} t={t} />

      {customerCode && <RejectedPayment key={customerCode} hidden={cartOpen || accountOpen} t={t} />}
      {customerCode && <CancelledOrder key={`cancelado-${customerCode}`} hidden={cartOpen || accountOpen} language={language} t={t} />}
      {favoritesOpen && <FavoritesPanel favorites={favorites} picks={picks} failed={alertError} onClose={() => setFavoritesOpen(false)} onRemove={toggleFavorite} onNotify={(product) => void askStockAlert(product.variants)} onSee={(product) => { setFavoritesOpen(false); showProduct(product); }} t={t} />}
      <WinkyNews
        customerCode={customerCode}
        guest={guestProducts}
        alerts={arrivedAlerts.filter((alert, index) => arrivedAlerts.findIndex((item) => item.product_id === alert.product_id) === index)}
        hidden={favoritesOpen || cartOpen || accountOpen || quickViewProduct !== null || placedOrder !== null}
        language={language}
        formatPrice={formatPrice}
        onLook={loadStockAlerts}
        onPrices={refreshCatalog}
        onCart={() => setCartOpen(true)}
        onSee={seeArrived}
        onCloseAlerts={() => void closeStockAlerts(arrivedAlerts)}
        t={t}
      />
      {hasSession && <NewYear hidden={favoritesOpen || cartOpen || accountOpen || quickViewProduct !== null || placedOrder !== null} onDone={endNewYear} t={t} />}
      {customerCode && newYearDone && <OfferNews key={`ofertas-${customerCode}`} hidden={favoritesOpen || cartOpen || accountOpen || quickViewProduct !== null || placedOrder !== null} onSee={() => { chooseSection(storeSections.find((section) => section.name === "Ofertas")!); window.setTimeout(() => document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" }), 50); }} t={t} />}
      <CartWinky signedIn={hasSession} waiting={hasSession && (customerCode ? cartLoaded : !pricesLoading) && itemCount === 0} filled={itemCount > 0} bought={justBought} firstAdds={firstAdds} language={language} t={t} onShop={() => { setFavoritesOpen(false); setCartOpen(false); setAccountOpen(false); setQuickViewProduct(null); chooseSection(storeSections[0]); window.setTimeout(() => document.getElementById("catalogo")?.scrollIntoView({ behavior: "smooth" }), 50); }} />
      <WinkyStroll firstAdds={firstAdds} />
      {placedOrder && <OrderSent key={placedOrder.number} order={placedOrder.number} total={formatPrice(placedOrder.total)} arrives={placedOrder.date ? longDay(placedOrder.date, language) : ""} inReview={placedOrder.inReview} language={language} onClose={closeCart} onOrders={() => { closeCart(); openAccount(); }} t={t} />}
      {reserved && !reminderSeen && !cartOpen && !accountOpen && reserved.paid === 0 && daysSince(reserved.created_at) >= reminderDays && (
        <div className="staff-dialog">
          <div role="alertdialog" aria-modal="true" aria-labelledby="reminder-title">
            <h2 id="reminder-title">{t("Tu apartado está por vencer")}</h2>
            <p>{t("Guardamos tus {count} artículos hasta el {date}. Finaliza tu pedido para no perderlos.", { count: reserved.units, date: new Intl.DateTimeFormat(language, { dateStyle: "long" }).format(reservedUntil(reserved.created_at)) })}</p>
            <div className="staff-form-buttons">
              <button className="staff-button" type="button" autoFocus onClick={() => { setReminderSeen(true); setQuickViewProduct(null); setCartOpen(true); }}>{t("Ver mi carrito")}</button>
              <button className="staff-button is-light" type="button" onClick={() => setReminderSeen(true)}>{t("Ahora no")}</button>
            </div>
          </div>
        </div>
      )}

      <StoreFooter t={t} />
      <Greeting />
      <WhatsAppChat
        product={quickViewProduct}
        articles={availableProducts.map((product) => { const { photo, price } = pickOf(product); return { id: product.id, name: product.name, photo, price }; })}
        signedIn={signedIn}
        wholesale={customer?.price_type === "wholesale"}
        onSee={(id) => { const product = availableProducts.find((item) => item.id === id); if (product) showProduct(product); }}
        onPhoto={() => photoInputRef.current?.click()}
        onAccount={openAccount}
        language={language}
        t={t}
      />

      {cartOpen && (
        <div className="drawer-backdrop">
          <button className="backdrop-dismiss" type="button" aria-label={t("Cerrar carrito")} onClick={closeCart} />
          <aside className="cart-drawer" role="dialog" aria-modal="true" aria-labelledby="cart-title">
            <DrawerHero id="cart-title" title={t("Mi carrito")} count={itemCount} text={cartLines.length > 0 ? t("Lo que elegiste, listo para ti.") : undefined} onClose={closeCart} t={t} />
            <div className="drawer-body">
            {reserved && reserved.items.length > 0 && !placedOrder && <CartCountdown key={reserved.created_at} since={reserved.created_at} paid={reserved.paid > 0} language={language} onEnd={refreshCart} t={t} />}
            {soldOut.length > 0 && !placedOrder && (
              <div className="cart-items cart-sold-out">
                <p className="cart-price-note is-error" role="alert">{t(soldOut.every((item) => item.by_store) ? "La tienda retiró esto de tu apartado. Elimínalo para poder seguir." : soldOut.length === 1 ? "Un artículo de tu carrito se agotó. Elimínalo para poder seguir." : "Algunos artículos de tu carrito se agotaron. Elimínalos para poder seguir.")}</p>
                {soldOut.map((item) => (
                  <div className="cart-item" key={item.variant_id}>
                    <div className="cart-item-art">{item.photo ? <Image src={getSupabaseBrowserClient()!.storage.from("product-images").getPublicUrl(item.photo).data.publicUrl} alt="" width={240} height={280} /> : "📦"}</div>
                    <div className="cart-item-details">
                      <strong>{t(item.product_name)}</strong>
                      {item.option_name && <span>{item.option_name.split(" · ").map((text) => t(text)).join(" · ")}</span>}
                      <b className="sold-out-mark">{t(item.by_store ? "Retirado" : "Agotado")}</b>
                    </div>
                    <div className="cart-item-end"><button className="sold-out-remove" type="button" disabled={savingCart} aria-label={t("Quitar {name} del carrito", { name: t(item.product_name) })} onClick={() => removeSoldOut(item.variant_id)}>{t("Eliminar")}</button></div>
                  </div>
                ))}
              </div>
            )}
            {!placedOrder && reduced.map((item) => (
              <div className="cart-price-note is-error cart-reduced" role="alert" key={item.variant_id}>
                <span>{t(item.by_store ? "La tienda retiró {count} de {name} y te quedan {kept} en tu apartado." : "Se nos agotó {name}: te retiramos {count} y te quedan {kept} en tu apartado. Disculpa el inconveniente.", { name: [item.product_name, ...item.option_name.split(" · ")].filter(Boolean).map((text) => t(text)).join(" · "), count: item.quantity, kept: item.kept! })}</span>
                <button className="sold-out-remove" type="button" disabled={savingCart} onClick={() => removeSoldOut(item.variant_id)}>{t("Entendido")}</button>
              </div>
            ))}
            {cartLines.length > 0 ? (
              <>
                <div className={`cart-items${cartLines.length > 4 ? " is-compact" : ""}`}>{cartLines.map(({ key, product, quantity, selection, price = cartPrice(product) }) => {
                  const photo = photosFor(product, selection)[0];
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
                          ? <Image src={photo.url} alt="" width={240} height={280} />
                          : product.emoji}
                      </div>
                      <div className="cart-item-details">
                        <strong>{t(product.name)}</strong>
                        {optionText && <span>{optionText}</span>}
                        <span>{price < product.price ? <><del>{formatPrice(priceBefore(product, price))}</del> <b className="price-off">{formatPrice(price)}</b></> : formatPrice(price)}</span>
                        <div className="quantity-control">
                          <button type="button" aria-label={t("Quitar una unidad de {name}", { name: t(product.name) })} onClick={() => changeSelectedQuantity(product, -1, normalizedSelection)}>−</button>
                          <span>{quantity}</span>
                          <button type="button" aria-label={t("Añadir una unidad de {name}", { name: t(product.name) })} disabled={soldOut.length > 0} aria-disabled={(stockVariant !== undefined && quantity >= stockVariant.stock) || unitsInCart(product.id) >= productLimit} onClick={() => changeSelectedQuantity(product, 1, normalizedSelection)}>+</button>
                        </div>
                      </div>
                      <div className="cart-item-end">
                        <strong className="line-total">{formatPrice(price * quantity)}</strong>
                        <RemoveButton label={t("Quitar {name} del carrito", { name: t(product.name) })} onClick={() => setQuantity(key, 0)} />
                      </div>
                      {cartLimit?.key === key && cartLimit.quantity === quantity && (
                        <p className="cart-limit" role="alert" key={cartLimit.times}>
                          <strong>{t(cartLimit.full ? "Máximo {count} unidades" : "No hay más existencias", { count: productLimit })}</strong>
                          {cartLimit.full ? t("Es lo más que puedes llevar de un mismo producto en cada pedido.") : t(quantity === 1 ? "Ya tienes en tu carrito la única unidad disponible." : "Ya tienes en tu carrito las {count} unidades disponibles.", { count: quantity })}
                        </p>
                      )}
                    </div>
                  );
                })}</div>
                <div className="cart-summary">
                  {!signedIn && !customer?.wholesale && <p className="cart-price-note">{t("¿Ya eres cliente mayorista?")} <button type="button" onClick={openAccount}>{t("Iniciar sesión")}</button></p>}
                  {cartError && !cartError.includes("SOLD_OUT_IN_CART") && <p className="cart-price-note is-error" role="alert">{t(orderErrorText(cartError))}</p>}
                  {pricesFailed && <p className="cart-price-note is-error" role="alert">{t("No pudimos cargar tus precios. Recarga la página.")}</p>}
                  {customer?.wholesale && <p className="cart-price-note is-active" role="status">✓ {t("Tienes precios al por mayor en todos los productos.")}</p>}
                  {itemCount < wholesaleMinimum && (!signedIn || (customer && !customer.price_type && !customer.wholesale)) && <p className="cart-price-note is-goal is-wholesale" role="status">{t(wholesaleMinimum - itemCount === 1 ? "Añade 1 artículo más, igual o distinto, y todo te sale al por mayor." : "Añade {count} artículos más, iguales o distintos, y todo te sale al por mayor.", { count: wholesaleMinimum - itemCount })}</p>}
                  <p className={`cart-price-note${charges.promotion ? " is-active" : " is-goal is-promo"}`} role="status">
                    {charges.promotion
                      ? <>✓ {t("Tienes {percent}% de descuento y envío gratis.", { percent: promotionPercent })}</>
                      : t("Añade {missing} más en productos sin oferta y recibe {percent}% de descuento y envío gratis. Es desde {minimum}.", { missing: formatPrice(charges.missing), percent: promotionPercent, minimum: formatPrice(promotionMinimum) })}
                    {cartLines.some((line) => line.product.offerPrice !== undefined) && <> {t("Los productos en oferta no suman ni llevan descuento.")}</>}
                    {!charges.promotion && <i className="promo-meter" aria-hidden="true"><i style={{ width: `${Math.max(4, Math.min(100, 100 - charges.missing / promotionMinimum * 100))}%` }} /></i>}
                  </p>
                  {guestPromotions.map((promotion) => <p className="cart-price-note is-active" key={promotion.id}><span aria-hidden="true">🎁</span> {t(promotion.name)}. {t("Se aplica al entrar a tu cuenta.")}</p>)}
                  {reserved?.promotions.filter((promotion) => promotion.missing > 0 && promotion.variants.length > 0).map((promotion) => (
                    <div className="cart-gift" key={promotion.id}>
                      <strong><span aria-hidden="true">🎁</span> {t(promotion.name)}</strong>
                      <span>{t("Agrega {count} × {gift} de tu combo:", { count: promotion.missing, gift: t(promotion.gift) })}</span>
                      <div>{promotion.variants.map((variant) => <button type="button" key={variant.id} disabled={savingCart} onClick={() => setVariant(variant.id, variant.quantity + Math.min(promotion.missing, variant.stock))}>{variant.name ? variant.name.split(" · ").map((text) => t(text)).join(" · ") : t("Agregar")}</button>)}</div>
                    </div>
                  ))}
                  {reserved?.points !== undefined && <CartBenefits cart={reserved} disabled={savingCart || sendingOrder} earning={charges.total - charges.shipping} onChange={setBenefits} t={t} />}
                  <div className="cart-bill">
                  <div className="subtotal-row"><span>{t("Subtotal")}</span><strong>{formatPrice(charges.subtotal)}</strong></div>
                  {reserved?.promotions.filter((promotion) => promotion.amount > 0).map((promotion) => <div className="subtotal-row is-off" key={promotion.id}><span>🎁 {t(promotion.name)}</span><strong>−{formatPrice(promotion.amount)}</strong></div>)}
                  {charges.discount > 0 && <div className="subtotal-row is-off"><span>{t("Descuento")}</span><strong>−{formatPrice(charges.discount)}</strong></div>}
                  {charges.coupon > 0 && <div className="subtotal-row is-off"><span>{t("Cupón {code}", { code: reserved?.coupon?.code ?? "" })}</span><strong>−{formatPrice(charges.coupon)}</strong></div>}
                  {charges.points > 0 && <div className="subtotal-row is-off"><span>{t("Tus Winky puntos")}</span><strong>−{formatPrice(charges.points)}</strong></div>}
                  <div className="subtotal-row"><span>{t("Envío")}</span><strong className={charges.promotion ? "is-free" : undefined}>{!charges.promotion && shippingRate === null && reserved?.shipping_override == null ? t(accountCode ? "Por confirmar" : signedIn ? "Completa tus datos para verlo" : "Entra a tu cuenta para verlo") : charges.shipping > 0 ? formatPrice(charges.shipping) : t("Gratis")}</strong></div>
                  {deliveryDate && delivery.method === "delivery" && <p className="cart-price-note is-active">🚚 {t("Si finalizas tu pedido hoy, te llega aproximadamente el {date}.", { date: longDay(deliveryDate, language) })}</p>}
                  {(charges.promotion || shippingRate !== null || reserved?.shipping_override != null) && <div className={`subtotal-row is-total${deposit + credit > 0 ? "" : " is-due"}`}><span>{t("Total")}</span><strong>{formatPrice(charges.total)}</strong></div>}
                  {deposit > 0 && <div className="subtotal-row is-off"><span>{t("Abonado")}</span><strong>−{formatPrice(deposit)}</strong></div>}
                  {credit > 0 && <div className="subtotal-row is-off"><span>{t("Tu saldo a favor")}</span><strong>−{formatPrice(credit)}</strong></div>}
                  {deposit + credit > 0 && <div className="subtotal-row is-total is-due"><span>{t("Por pagar")}</span><strong>{formatPrice(toPay)}</strong></div>}
                  </div>
                  {!signedIn ? (
                    <button className="primary-button checkout-button" type="button" onClick={openAccount}>{t("Inicia sesión para hacer tu pedido")}</button>
                  ) : customer && !customer.code ? (
                    isStorePreview() || isStaffDevice() ? (
                      <p className="cart-price-note is-error">{t("Esta es una cuenta del personal. Para comprar, entra con una cuenta de cliente.")}</p>
                    ) : (
                      <>
                        <p className="cart-price-note">{t("Solo falta tu dirección para activar tu código de cliente y hacer tu pedido.")}</p>
                        <button className="primary-button checkout-button" type="button" onClick={openAccount}>{t("Completar mis datos")}</button>
                      </>
                    )
                  ) : (
                    <form className="order-form" onSubmit={sendOrder}>
                      <DeliveryFields total={toPay} formatPrice={formatPrice} value={delivery} onChange={setDelivery} t={t} savedAddress={customer?.address} />
                      {orderError === usedVoucher ? <UsedPayment t={t} /> : orderError && <p className="cart-price-note is-error" role="alert">{t(orderError)}</p>}
                      <button className="primary-button checkout-button" type="submit" disabled={!reserved || soldOut.length > 0 || savingCart || pricesLoading || pricesFailed || sendingOrder}>{t(sendingOrder ? "Enviando pedido…" : savingCart || pricesLoading ? "Calculando precios…" : soldOut.length > 0 ? "Elimina lo agotado para seguir" : "Finalizar pedido")}</button>
                    </form>
                  )}
                </div>
              </>
            ) : placedOrder ? (
              <div className="empty-cart" role="status">
                <strong>✓ {t("¡Pedido recibido!")}</strong>
                <p>{t("Tu pedido es el número {number}, por un total de {total}.", { number: placedOrder.number, total: formatPrice(placedOrder.total) })}</p>
                {placedOrder.date && <p>🚚 {t("Fecha aproximada de entrega:")} <strong>{longDay(placedOrder.date, language)}</strong></p>}
                {placedOrder.inReview && <p>{t("Tu pago está en revisión. Puedes ver el estado en Mi cuenta.")}</p>}
                <button className="primary-button" type="button" onClick={closeCart}>{t("Seguir comprando")}</button>
              </div>
            ) : soldOut.length > 0 ? null : (
              <div className="empty-cart"><strong>{t("Tu carrito está vacío")}</strong><button className="primary-button" type="button" onClick={closeCart}>{t("Ir a la tienda")}</button></div>
            )}
            <DrawerPicks picks={picks} onSee={(product) => { closeCart(); showProduct(product); }} t={t} />
            <ReturnPolicy t={t} onRequest={openAccount} />
            <ProblemReport t={t} />
            </div>
          </aside>
        </div>
      )}
    </main>
  );
}
