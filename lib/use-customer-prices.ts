"use client";

import { useCallback, useEffect, useState } from "react";
import type { WholesaleOffers } from "@/lib/offers";
import { wholesaleMinimum } from "@/lib/store-rules";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

// Unidades en el carrito para que un cliente sin primera compra pase al por mayor.
// La base de datos aplica la misma regla en "customer_prices".
export { wholesaleMinimum };

type CustomerPrices = {
  code: string | null;
  address?: string;
  price_type: "wholesale" | "retail" | null;
  wholesale: boolean;
  prices: Record<string, number[]>;
  offers?: WholesaleOffers;
};
type Loaded = { key: string; data: CustomerPrices | null };

// El precio de un producto depende de cuántas unidades de ese producto se llevan.
export function tierFor(units: number) {
  return units >= 12 ? 3 : units >= 6 ? 2 : units >= 3 ? 1 : 0;
}

export function useCustomerPrices(units: number, version: number) {
  const supabase = getSupabaseBrowserClient();
  const [userId, setUserId] = useState<string | null>();
  const [account, setAccount] = useState<{ userId: string; code: string | null } | null>(null);
  const [loaded, setLoaded] = useState<Loaded | null>(null);
  const reachedMinimum = units >= wholesaleMinimum;
  // Sin cuenta solo hay precios al por mayor al llegar al mínimo. "undefined": todavía no se sabe si hay sesión.
  const key = userId || (userId === null && reachedMinimum) ? `${userId}:${reachedMinimum}` : "";

  useEffect(() => {
    if (!supabase) return;
    const { data } = supabase.auth.onAuthStateChange((_event, session) => setUserId(session?.user.id ?? null));
    return () => data.subscription.unsubscribe();
  }, [supabase]);

  useEffect(() => {
    if (!supabase || !key) return;
    let active = true;
    void supabase.rpc("customer_prices", { p_units: reachedMinimum ? wholesaleMinimum : 0 }).then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar los precios del cliente.", error);
      if (!active) return;
      if (userId && !error) setAccount({ userId, code: (data as CustomerPrices).code });
      setLoaded({ key, data: error ? null : data as CustomerPrices });
    });
    return () => { active = false; };
  }, [key, reachedMinimum, supabase, userId, version]);

  const current = key && loaded?.key === key ? loaded : null;
  const customer = current?.data ?? null;
  const unitPrice = useCallback((product: { id: string; price: number; offerPrice?: number }, productUnits: number) => {
    const wholesale = customer?.wholesale ? customer.prices[product.id]?.[tierFor(productUnits)] : undefined;
    return Math.min(product.price, product.offerPrice ?? product.price, Number(wholesale ?? product.price));
  }, [customer]);
  return {
    customer,
    // No cambia mientras se recargan los precios.
    customerCode: userId && account?.userId === userId ? account.code : null,
    signedIn: Boolean(userId),
    userId: userId ?? null,
    loading: key !== "" && current === null,
    failed: current !== null && current.data === null,
    unitPrice,
  };
}
