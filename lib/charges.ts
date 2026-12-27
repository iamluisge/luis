import { useEffect, useState } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type DeliveryRate = { province: string; sector: string; amount: number };
type Place = { province: string | null; municipality: string | null };

// La base de datos aplica las mismas reglas en "price_order".
export const promotionMinimum = 10_000;
export const promotionPercent = 5;

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();

/** Manda el municipio, luego la provincia y luego la tarifa general. */
export function rateFor(rates: DeliveryRate[], { province, municipality }: Place) {
  const find = (place: string, sector: string) => rates.find((rate) => plain(rate.province) === plain(place) && plain(rate.sector) === plain(sector));
  const rate = (province && ((municipality && find(province, municipality)) || find(province, ""))) || find("", "");
  return rate ? Number(rate.amount) : null;
}

/** Con el mínimo en productos sin oferta: descuento sobre ellos y envío gratis. "combos" es lo que ya rebajaron, y "extra", el cupón y los puntos que calculó la base de datos. */
export function orderCharges(lines: { amount: number; onOffer: boolean }[], rate: number | null, manual?: { shipping: number | null; discount: number | null }, combos: { amount: number; onOffer: boolean }[] = [], extra: { coupon_discount?: number; points_used?: number } | null = null) {
  const cents = (amount: number) => Math.round(amount * 100);
  const subtotal = lines.reduce((sum, line) => sum + cents(line.amount), 0);
  const promo = combos.reduce((sum, combo) => sum + cents(combo.amount), 0);
  const regular = lines.reduce((sum, line) => sum + (line.onOffer ? 0 : cents(line.amount)), 0) - combos.reduce((sum, combo) => sum + (combo.onOffer ? 0 : cents(combo.amount)), 0);
  const promotion = regular >= promotionMinimum * 100;
  const wanted = manual?.discount == null ? null : cents(manual.discount);
  const discount = wanted !== null ? (wanted < subtotal - promo ? wanted : 0) : promotion ? Math.round(regular * promotionPercent / 100) : 0;
  const shipping = manual?.shipping != null ? cents(manual.shipping) : promotion ? 0 : cents(rate ?? 0);
  const coupon = cents(Number(extra?.coupon_discount ?? 0));
  const points = cents(Number(extra?.points_used ?? 0));
  return {
    coupon: coupon / 100,
    points: points / 100,
    subtotal: subtotal / 100,
    discount: discount / 100,
    shipping: shipping / 100,
    promo: promo / 100,
    total: (subtotal - promo - discount - coupon - points + shipping) / 100,
    promotion,
    missing: Math.max(0, promotionMinimum - regular / 100),
  };
}

/** Las tarifas de envío; hace falta una sesión abierta. */
export function useDeliveryRates(enabled: boolean) {
  const [rates, setRates] = useState<DeliveryRate[]>([]);
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !enabled) return;
    let active = true;
    void supabase.from("delivery_rates").select("province, sector, amount").returns<DeliveryRate[]>().then(({ data, error }) => {
      if (error) console.error("No se pudieron cargar los costos de envío.", error);
      else if (active) setRates(data);
    });
    return () => { active = false; };
  }, [enabled]);
  return rates;
}
