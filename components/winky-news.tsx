"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import WinkyStage from "@/components/winky-stage";
import { bark, fetchVoice, soundArrival, useWinkyVoice } from "@/components/use-winky-voice";
import type { Language, Translate } from "@/lib/i18n";
import { offerNames } from "@/lib/offers";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { arrivalMs, nextArrival, type Arrival } from "@/lib/winky-arrivals";
import { lockVoice } from "@/lib/winky-audio";
import { mergePrices, type PriceChange, type PriceNews, type StockAlert } from "@/lib/winky-news";

/** Cada cuánto se mira si cambió algo mientras la tienda está abierta. */
const lookEveryMs = 2 * 60_000;
const guestPricesKey = "winkel-cart-prices";

/** Un producto del carrito de quien no ha entrado a su cuenta, con lo que cuesta ahora. */
export type GuestProduct = { id: string; name: string; price: number; offer?: PriceChange["offer_kind"] };

function readPrices(): Record<string, number> {
  try { return JSON.parse(window.localStorage.getItem(guestPricesKey) ?? "{}") as Record<string, number>; } catch { return {}; }
}
const savePrices = (products: GuestProduct[]) => window.localStorage.setItem(guestPricesKey, JSON.stringify(Object.fromEntries(products.map(({ id, price }) => [id, price]))));

/** Winky llega al centro a contar lo que cambió: precios de lo que hay en el carrito y artículos de la lista de deseos que volvieron. */
export default function WinkyNews({ customerCode, guest, alerts, hidden, language, formatPrice, onLook, onPrices, onCart, onSee, onCloseAlerts, t }: {
  customerCode: string | null;
  /** Nulo con la sesión abierta o mientras carga la tienda. */
  guest: GuestProduct[] | null;
  alerts: StockAlert[];
  hidden: boolean;
  language: Language;
  formatPrice: (price: number) => string;
  /** Vuelve a mirar la lista de deseos. */
  onLook: () => void;
  /** Hay precios nuevos: la tienda y el carrito se ponen al día. */
  onPrices: () => void;
  onCart: () => void;
  onSee: (alert: StockAlert) => void;
  onCloseAlerts: () => void;
  t: Translate;
}) {
  const [news, setNews] = useState<PriceNews[]>([]);
  const [guestNews, setGuestNews] = useState<PriceChange[]>([]);
  const [arrival, setArrival] = useState<Arrival | null>(null);
  const { talking, say, hush, audible } = useWinkyVoice(true);
  // La bienvenida va primero: Winky no puede estar en dos sitios.
  const [greeted, setGreeted] = useState(false);
  useEffect(() => {
    const started = Date.now();
    const timer = window.setInterval(() => {
      if (Date.now() - started < 1500 || document.querySelector(".greeting")) return;
      window.clearInterval(timer);
      setGreeted(true);
    }, 300);
    return () => window.clearInterval(timer);
  }, []);
  const actions = useRef({ onLook, onPrices });
  actions.current = { onLook, onPrices };
  const knownRef = useRef(new Set<string>());

  const look = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("price_news");
    if (error) return console.warn("No se pudo saber si cambió algún precio.", error);
    const found = data as PriceNews[];
    setNews(found);
    if (found.some(({ id }) => !knownRef.current.has(id))) actions.current.onPrices();
    for (const { id } of found) knownRef.current.add(id);
  }, []);
  useEffect(() => {
    if (!customerCode) return setNews([]);
    void look();
    const again = () => {
      if (document.visibilityState !== "visible") return;
      void look();
      actions.current.onLook();
    };
    const timer = window.setInterval(again, lookEveryMs);
    document.addEventListener("visibilitychange", again);
    return () => { window.clearInterval(timer); document.removeEventListener("visibilitychange", again); };
  }, [customerCode, look]);

  // Lo que volvió seguía agotado en la tienda que ya estaba abierta.
  const arrived = alerts.map(({ id }) => id).join();
  useEffect(() => { if (arrived) actions.current.onPrices(); }, [arrived]);

  // Sin cuenta, el precio que vio al elegirlo se recuerda en este navegador.
  useEffect(() => {
    if (!guest) return setGuestNews([]);
    const saved = readPrices();
    const changed = guest.flatMap(({ id, name, price, offer }) => saved[id] !== undefined && saved[id] !== price
      ? [{ product_id: id, product_name: name, old_price: saved[id], new_price: price, offer_kind: price < saved[id] ? offer ?? null : null }] : []);
    setGuestNews(changed);
    if (changed.length === 0) savePrices(guest);
  }, [guest]);

  const prices = customerCode ? mergePrices(news) : guestNews;
  const mode = hidden || !greeted ? null : prices.length > 0 ? "prices" : alerts.length > 0 ? "back" : null;
  // Si llega algo distinto mientras está en pantalla, lo dice otra vez.
  const subject = mode === "prices" ? prices.map((change) => `${change.product_id}:${change.new_price}`).join() : mode ? alerts.map(({ id }) => id).join() : "";

  useEffect(() => {
    if (!mode) return;
    let active = true;
    const coming = nextArrival();
    setArrival(coming);
    async function speak() {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const arrived = new Promise((next) => window.setTimeout(next, arrivalMs));
      const voice = fetchVoice({ news: mode, language }, data.session?.access_token);
      voice.catch(() => {});
      while (active) {
        await audible();
        // La bienvenida va primero, y necesita un momento para salir.
        await new Promise((next) => window.setTimeout(next, 250));
        for (let turn = 0; turn < 40 && active && document.querySelector(".greeting"); turn += 1) await new Promise((next) => window.setTimeout(next, 500));
        if (!active) return;
        try {
          await soundArrival(say, coming);
          await arrived;
          if (!active) return;
          await say([bark, { source: voice }]);
          return;
        } catch (error) {
          // El navegador le quitó la voz: vuelve a intentarlo con el próximo toque.
          if (!(error instanceof DOMException && error.name === "NotAllowedError")) throw error;
          lockVoice();
        }
      }
    }
    speak().catch((error: unknown) => console.warn("No se pudo oír a Winky.", error));
    return () => { active = false; hush(); };
  }, [audible, hush, language, mode, say, subject]);

  async function closePrices() {
    if (!customerCode) {
      if (guest) savePrices(guest);
      return setGuestNews([]);
    }
    const seen = news.map(({ id }) => id);
    setNews([]);
    const { error } = await getSupabaseBrowserClient()!.rpc("price_news_seen", { p_changes: seen });
    if (error) console.error("No se pudo guardar que vio los precios nuevos.", error);
  }

  if (!mode) return null;
  if (mode === "back") return (
    <WinkyStage key={subject} arrival={arrival} talking={talking} title={t("¡Ya está disponible!")} text={t("Volvió lo que estabas esperando. Añádelo a tu carrito antes de que se agote.")}
      list={<ul>{alerts.map((alert) => <li key={alert.id}><span><strong>{t(alert.product_name)}</strong>{[alert.color, alert.design, alert.size].filter(Boolean).map((text) => t(text)).join(" · ")}</span><button type="button" onClick={() => onSee(alert)}>{t("Ver producto")}</button></li>)}</ul>}>
      <button type="button" onClick={onCloseAlerts}>{t("Entendido")}</button>
    </WinkyStage>
  );
  return (
    <WinkyStage key={subject} arrival={arrival} talking={talking} title={t(prices.length === 1 ? "Cambió un precio en tu carrito" : "Cambiaron precios en tu carrito")} text={t("Revísalo antes de finalizar tu pedido.")}
      list={<ul>{prices.map((change) => <li key={change.product_id}><span><strong>{t(change.product_name)}</strong>{change.offer_kind && <em>{t(offerNames[change.offer_kind])}</em>}</span><span className="winky-price"><del>{formatPrice(Number(change.old_price))}</del><b>{formatPrice(Number(change.new_price))}</b></span></li>)}</ul>}>
      <button className="is-main" type="button" onClick={() => { void closePrices(); onCart(); }}>{t("Ver mi carrito")}</button>
      <button type="button" onClick={() => void closePrices()}>{t("Entendido")}</button>
    </WinkyStage>
  );
}
