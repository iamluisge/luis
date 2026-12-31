"use client";

import type { BlockedProduct } from "@/lib/app-blocked-list";
import { withoutBlocked } from "@/lib/app-filter";

/**
 * Google Play no admite algunos productos, como los de adultos. Administración los marca, y la aplicación no los enseña a nadie:
 * ni a los clientes ni al personal. En la página web siguen igual. Se hace en un solo lugar, sobre todo lo que llega, para que ninguna pantalla se quede fuera.
 */
const flag = "winkel-en-la-aplicacion";
const savedKey = "winkel-fuera-de-la-aplicacion";
const freshMs = 60_000;

function openedInApp() {
  try {
    if (window.sessionStorage.getItem(flag)) return true;
    const inApp = new URLSearchParams(window.location.search).has("app")
      || document.referrer.startsWith("android-app://com.winkel.tienda")
      || window.matchMedia("(display-mode: standalone), (display-mode: fullscreen)").matches;
    if (inApp) window.sessionStorage.setItem(flag, "1");
    return inApp;
  } catch {
    return false;
  }
}

function install() {
  const original = window.fetch.bind(window);
  let asked = 0;
  let list: Promise<BlockedProduct[] | null> | undefined;

  async function load(): Promise<BlockedProduct[] | null> {
    try {
      const response = await original("/api/app-blocked", { signal: AbortSignal.timeout(9_000) });
      if (!response.ok) throw new Error(`Contestó ${response.status}.`);
      const { products } = await response.json() as { products: BlockedProduct[] };
      window.localStorage.setItem(savedKey, JSON.stringify(products));
      return products;
    } catch (error) {
      console.warn("No se pudo actualizar la lista de productos que no salen en la aplicación.", error);
      asked = 0;
      const saved = window.localStorage.getItem(savedKey);
      return saved ? JSON.parse(saved) as BlockedProduct[] : null;
    }
  }
  const blocked = () => {
    if (!list || Date.now() - asked > freshMs) {
      asked = Date.now();
      list = load();
    }
    return list;
  };
  void blocked();

  window.fetch = async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, window.location.href);
    const own = url.origin === window.location.origin && url.pathname.startsWith("/api/");
    if (!own && !/\/rest\/v1\//.test(url.pathname)) return original(input, init);
    // A las respuestas de Winky, el servidor les quita esos productos antes de contestar.
    const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
    if (own) headers.set("x-winkel-app", "1");
    const [response, products] = await Promise.all([original(input, { ...init, headers }), blocked()]);
    if (!/json/.test(response.headers.get("content-type") ?? "") || !response.body) return response;
    // Sin saber cuáles son, la tienda no se enseña: vuelve a pedirla.
    if (!products) return own && url.pathname === "/api/store-catalog" ? Response.json({ error: "Inténtalo otra vez." }, { status: 503 }) : response;
    if (products.length === 0) return response;
    const text = await response.text();
    const kept = new Headers(response.headers);
    kept.delete("content-encoding");
    kept.delete("content-length");
    return new Response(withoutBlocked(text, products), { status: response.status, statusText: response.statusText, headers: kept });
  };
}

if (typeof window !== "undefined" && openedInApp()) install();

/** Va primero en la página: así queda puesto antes de pedir nada. */
export default function AppGuard() {
  return null;
}
