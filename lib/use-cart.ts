"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import type { BenefitProblem } from "@/lib/benefits";
import type { AppliedPromotion } from "@/lib/offers";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type ServerCart = {
  id: string;
  number: number;
  created_at: string;
  units: number;
  wholesale: boolean;
  total: number;
  source: "web" | "store";
  discount: number;
  shipping_cost: number;
  promo_discount: number;
  /** "variants": con qué opciones puede completar el regalo que le falta. */
  promotions: (AppliedPromotion & { gift: string; variants: { id: string; name: string; stock: number; quantity: number }[] })[];
  /** Abonos del cliente. */
  paid: number;
  /** Saldo a favor del cliente: se descuenta solo al confirmar. */
  credit: number;
  /** Puntos que tiene el cliente y los que se usan aquí, y su cupón. "problem" dice por qué no vale. */
  points: number;
  points_minimum: number;
  use_points: boolean;
  points_used: number;
  coupon: { code: string; problem: BenefitProblem | null } | null;
  coupon_discount: number;
  /** Lo que puso administración a mano; null es automático. */
  shipping_override: number | null;
  discount_override: number | null;
  note: string | null;
  province: string | null;
  municipality: string | null;
  delivery: { province: string; municipality: string; sector: string; address: string } | null;
  items: {
    variant_id: string;
    product_id: string;
    color: string;
    design: string;
    size: string;
    product_name: string;
    option_name: string;
    quantity: number;
    unit_price: number;
    on_offer: boolean;
    available: number;
  }[];
};
type Cart = Record<string, number>;
/** Lo que tenía apartado y la tienda sacó del inventario: sigue en su carrito, agotado, hasta que lo elimine. */
export type SoldOutItem = { variant_id: string; product_name: string; option_name: string; quantity: number; /** Cuántas le quedan. Con cero no puede seguir hasta eliminarlo. */ kept?: number; /** No se agotó: lo quitó la tienda. */ by_store?: boolean; photo: string | null };

const storageKey = "winkel-cart";

// Sin cuenta, el carrito vive en este navegador. Con cuenta de cliente es su
// apartado: se guarda en el sistema y las unidades quedan reservadas.
export function useCart({ customerCode, signedIn, ready, version, keyOf, variantOf, isStoredCart }: {
  customerCode: string | null;
  signedIn: boolean;
  ready: boolean;
  version: number;
  keyOf: (item: ServerCart["items"][number]) => string;
  variantOf: (key: string) => string | undefined;
  isStoredCart: (value: unknown) => value is Cart;
}) {
  const [cart, setCartState] = useState<Cart>({});
  const [reserved, setReserved] = useState<ServerCart | null>(null);
  const [soldOut, setSoldOut] = useState<SoldOutItem[]>([]);
  const [available, setAvailable] = useState<Record<string, number>>({});
  const [errorCode, setErrorCode] = useState("");
  const [loadedFor, setLoadedFor] = useState<string | null>(null);
  const [saving, setSaving] = useState(0);
  /** Cuántas veces puso el cliente lo primero en un carrito vacío. */
  const [firstAdds, setFirstAdds] = useState(0);
  const cartRef = useRef<Cart>({});
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const pendingRef = useRef(0);
  const helpers = useRef({ keyOf, variantOf, isStoredCart });
  helpers.current = { keyOf, variantOf, isStoredCart };

  const show = useCallback((next: Cart) => {
    cartRef.current = next;
    setCartState(next);
  }, []);

  const readStored = useCallback((): Cart => {
    try {
      const stored: unknown = JSON.parse(window.localStorage.getItem(storageKey) ?? "{}");
      return helpers.current.isStoredCart(stored) ? stored : {};
    } catch {
      return {};
    }
  }, []);

  const showServer = useCallback((server: ServerCart | null) => {
    setReserved(server);
    show(Object.fromEntries((server?.items ?? []).map((item) => [helpers.current.keyOf(item), item.quantity])));
    setAvailable((current) => ({ ...current, ...Object.fromEntries((server?.items ?? []).map((item) => [item.variant_id, item.available])) }));
  }, [show]);

  // Los cambios se guardan uno por uno y en orden, aunque se pulse muy rápido.
  const enqueue = useCallback((work: () => Promise<void>, quiet = false) => {
    pendingRef.current += 1;
    // Lo que se pone al día solo no bloquea los botones.
    if (!quiet) setSaving((count) => count + 1);
    queueRef.current = queueRef.current.then(work).catch((error: unknown) => {
      console.error("No se pudo guardar el carrito.", error);
      setErrorCode("SAVE_FAILED");
    }).finally(() => {
      pendingRef.current -= 1;
      if (!quiet) setSaving((count) => count - 1);
    });
    return queueRef.current;
  }, []);

  const save = useCallback(async (variantId: string, quantity: number) => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("set_cart_item", { p_variant: variantId, p_quantity: quantity });
    if (error) throw error;
    const result = data as { cart: ServerCart | null; available: number };
    setReserved(result.cart);
    setAvailable((current) => ({ ...current, [variantId]: result.available }));
    return result.cart;
  }, []);

  const reload = useCallback(async () => {
    const supabase = getSupabaseBrowserClient()!;
    const [{ data, error }, gone] = await Promise.all([supabase.rpc("get_cart"), supabase.rpc("my_sold_out")]);
    if (error) throw error;
    if (gone.error) console.error("No se pudo saber si algo de su apartado se agotó.", gone.error);
    else setSoldOut(gone.data as SoldOutItem[]);
    return data as ServerCart | null;
  }, []);

  useEffect(() => {
    if (!signedIn) {
      setReserved(null);
      setAvailable({});
      setSoldOut([]);
      setLoadedFor(null);
      show(readStored());
    }
  }, [readStored, show, signedIn]);

  useEffect(() => {
    if (!customerCode || !ready) return;
    let active = true;
    void enqueue(async () => {
      let server = await reload();
      // Lo que eligió antes de entrar se suma a su apartado una sola vez.
      const guest = readStored();
      window.localStorage.removeItem(storageKey);
      for (const [key, quantity] of Object.entries(guest)) {
        const variantId = helpers.current.variantOf(key);
        if (!variantId) continue;
        const already = server?.items.find((item) => item.variant_id === variantId)?.quantity ?? 0;
        try {
          server = await save(variantId, already + quantity);
        } catch (error) {
          const { message = "", details } = error as { message?: string; details?: string };
          console.warn("Un artículo del carrito no se pudo apartar.", error);
          setErrorCode(message);
          // Se aparta cuando elimine lo agotado.
          if (message.includes("SOLD_OUT_IN_CART")) window.localStorage.setItem(storageKey, JSON.stringify({ ...readStored(), [key]: quantity }));
          // Entre lo de antes y lo nuevo pasa del máximo: se aparta lo que cabe.
          if (message.includes("PRODUCT_LIMIT") && Number(details) > already) server = await save(variantId, Number(details));
        }
      }
      if (!active) return;
      showServer(server);
      setLoadedFor(customerCode);
    });
    return () => { active = false; };
  }, [customerCode, enqueue, readStored, ready, reload, save, showServer, version]);

  const isReserved = customerCode !== null && loadedFor === customerCode;

  /** La tienda cambió algo de su apartado o de lo que hay: se mira otra vez, sin tocar lo que está guardando en este momento. */
  const refresh = useCallback(() => {
    if (!isReserved) return;
    void enqueue(async () => {
      if (pendingRef.current > 1) return;
      try {
        const server = await reload();
        if (pendingRef.current > 1) return;
        showServer(server);
        // Lo que ya no tiene en el carrito vuelve a mandar el inventario.
        setAvailable(Object.fromEntries((server?.items ?? []).map((item) => [item.variant_id, item.available])));
      } catch (error) {
        console.warn("No se pudo poner al día el carrito.", error);
      }
    }, true);
  }, [enqueue, isReserved, reload, showServer]);

  function setQuantity(key: string, quantity: number) {
    const next = { ...cartRef.current };
    const isFirst = quantity > 0 && Object.keys(next).length === 0 && (!customerCode || isReserved);
    if (quantity <= 0) delete next[key];
    else next[key] = quantity;
    show(next);
    setErrorCode("");
    if (!customerCode) {
      window.localStorage.setItem(storageKey, JSON.stringify(next));
      if (isFirst) setFirstAdds((count) => count + 1);
      return;
    }
    // Lo que agregó la tienda puede no estar en el catálogo de la web.
    const variantId = variantOf(key) ?? reserved?.items.find((item) => keyOf(item) === key)?.variant_id;
    if (!variantId) return;
    void enqueue(async () => {
      try {
        const server = await save(variantId, Math.max(0, quantity));
        if (pendingRef.current === 1) showServer(server);
        if (isFirst && server) setFirstAdds((count) => count + 1);
      } catch (error) {
        console.error("No se pudo apartar el artículo.", error);
        setErrorCode((error as { message?: string }).message || "SAVE_FAILED");
        showServer(await reload());
      }
    });
  }

  /** Deja un artículo en esa cantidad por su opción: sirve para los que no están en el catálogo. */
  function setVariant(variantId: string, quantity: number) {
    setErrorCode("");
    void enqueue(async () => {
      try {
        const server = await save(variantId, Math.max(0, quantity));
        if (pendingRef.current === 1) showServer(server);
      } catch (error) {
        console.error("No se pudo cambiar el artículo.", error);
        setErrorCode((error as { message?: string }).message || "SAVE_FAILED");
        showServer(await reload());
      }
    });
  }

  /** Elimina del carrito algo agotado. */
  function removeSoldOut(variantId: string) {
    setErrorCode("");
    void enqueue(async () => {
      const { error } = await getSupabaseBrowserClient()!.rpc("remove_my_sold_out", { p_variant: variantId });
      if (error) throw error;
      setSoldOut((current) => current.filter((item) => item.variant_id !== variantId));
    });
  }

  /** Pone o quita los puntos y el cupón: nulo deja lo que había. Si no se puede, falla con el motivo. */
  async function setBenefits(points: boolean | null, coupon: string | null) {
    let failure: unknown = null;
    await enqueue(async () => {
      const { data, error } = await getSupabaseBrowserClient()!.rpc("set_cart_benefits", { p_points: points, p_coupon: coupon });
      if (error) failure = error;
      else showServer(data as ServerCart);
    });
    if (failure) throw failure;
  }

  return {
    cart,
    reserved: isReserved ? reserved : null,
    /** Ya se sabe lo que el cliente tiene apartado. */
    loaded: isReserved,
    firstAdds,
    soldOut: isReserved ? soldOut.filter((item) => !item.kept) : [],
    /** Le retiraron algunas y todavía no ha dicho que lo vio. */
    reduced: isReserved ? soldOut.filter((item) => item.kept) : [],
    removeSoldOut,
    available,
    errorCode,
    saving: saving > 0,
    setQuantity,
    setVariant,
    setBenefits,
    refresh,
    clear: () => showServer(null),
  };
}
