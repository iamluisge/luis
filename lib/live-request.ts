const uuid = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** Lo que pide una página abierta cuando algo cambió: "v" es el aviso, y "solo" los productos que cambiaron. Ver lib/live-store.ts. */
export function liveRequest(params: URLSearchParams) {
  const only = params.get("solo")?.split(",");
  return {
    only,
    valid: !only || only.length <= 20 && only.every((id) => uuid.test(id)),
    // Todos piden lo mismo a la vez: Vercel lo busca una vez y lo reparte. Dura poco, para que nadie reciba algo viejo.
    cache: params.has("v") ? "public, max-age=0, s-maxage=5" : null,
  };
}
