/** Solo leen: si no contestan, se pueden pedir otra vez sin repetir nada. */
const reads = new Set(["staff_news", "order_counts", "due_orders", "preparing_today", "delivery_report", "revoked_collections", "delivery_expenses_to_review", "idle_products", "pending_excuses"]);

/** Sin contestar en este tiempo, la conexión se quedó colgada. La base de datos corta sola a los 8 segundos. */
const readMs = 9_000;
const writeMs = 12_000;

const sizeOf = (body: unknown) => typeof body === "string" ? body.length : body instanceof Blob ? body.size : 0;

async function once(input: RequestInfo | URL, init: RequestInit | undefined, ms: number) {
  const stop = new AbortController();
  const outside = init?.signal;
  if (outside?.aborted) stop.abort(outside.reason);
  else outside?.addEventListener("abort", () => stop.abort(outside.reason), { once: true });
  let late = false;
  // Sigue contando después de los encabezados: el contenido también se puede quedar a medias.
  window.setTimeout(() => { late = true; stop.abort(); }, ms);
  try {
    return await fetch(input, { ...init, signal: stop.signal });
  } catch (error) {
    // Con este nombre, Supabase no lo repite por su cuenta.
    if (late) throw new DOMException("Failed to fetch: no contestó a tiempo.", "AbortError");
    throw error;
  }
}

/**
 * En un teléfono con mala señal, una consulta puede quedarse esperando para siempre y el botón, trabado.
 * Aquí todas terminan: lo que solo lee se pide otra vez, y lo que guarda avisa que no se pudo, porque repetirlo solo podría hacerlo dos veces.
 */
export const limitedFetch: typeof fetch = async (input, init) => {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  // Las fotos y los archivos pesan: suben a su ritmo.
  if (typeof window === "undefined" || url.includes("/storage/v1/")) return fetch(input, init);
  const method = init?.method ?? "GET";
  const reading = method === "GET" || method === "HEAD" || reads.has(url.match(/\/rpc\/([a-z_]+)/)?.[1] ?? "");
  if (!reading) return once(input, init, writeMs + sizeOf(init?.body) / 20);
  try {
    return await once(input, init, readMs);
  } catch (error) {
    if (!(error instanceof DOMException && error.name === "AbortError") || init?.signal?.aborted) throw error;
    return once(input, init, writeMs);
  }
};
