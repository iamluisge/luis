import { reportBackground, TemporaryError } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import type { WaitingCustomer } from "@/lib/waiting";

/** Lo que devuelve "staff_news": sin artículos, la noticia ya está lista. */
export type NewsTopic = { kind: string; items: { key: string; label: string }[]; unseen: number; seen_at: string | null };

/** En orden de urgencia: qué dice cada noticia, a dónde lleva y qué dice cuando no queda nada. */
export const newsTopics: Record<string, { title: (count: number) => string; clear: string; href: string; action: string; /** No se puede marcar como vista: solo se va al resolverla. */ stays?: string }> = {
  problems: { title: (count) => count === 1 ? "1 problema reportado en la página" : `${count} problemas reportados en la página`, clear: "Problemas reportados", href: "/admin/problemas", action: "Ver reportes" },
  excuses: { title: (count) => count === 1 ? "1 justificación por decidir" : `${count} justificaciones por decidir`, clear: "Justificaciones por inactividad", href: "/admin/asistencia#justificaciones", action: "Ver justificación", stays: "Se quita cuando la aceptes o la rechaces." },
  payments: { title: (count) => count === 1 ? "1 pago por confirmar" : `${count} pagos por confirmar`, clear: "Pagos por confirmar", href: "/admin/pagos", action: "Ver pagos" },
  waiting: { title: (count) => count === 1 ? "1 cliente espera respuesta hace más de 8 horas" : `${count} clientes esperan respuesta hace más de 8 horas`, clear: "Clientes esperando respuesta en WhatsApp", href: "/admin/esperando", action: "Ver clientes", stays: "Se quita cuando les contesten en WhatsApp." },
  undelivered: { title: (count) => count === 1 ? "1 pedido no se pudo entregar" : `${count} pedidos no se pudieron entregar`, clear: "Pedidos no entregados", href: "/admin/pedidos?estado=packed", action: "Ver pedidos" },
  deliveries: { title: (count) => count === 1 ? "Tienes 1 pedido por entregar" : `Tienes ${count} pedidos por entregar`, clear: "Pedidos por entregar", href: "/admin/entregas", action: "Ver entregas" },
  replies: { title: (count) => count === 1 ? "1 cliente quiere su pedido de hoy" : `${count} clientes quieren su pedido de hoy`, clear: "Respuestas de clientes", href: "/admin/avisos", action: "Ver clientes" },
  routes: { title: (count) => count === 1 ? "Hoy se confirman los pedidos de 1 ruta" : `Hoy se confirman los pedidos de ${count} rutas`, clear: "Rutas de hoy", href: "/admin/avisos", action: "Ver rutas" },
  due: { title: (count) => count === 1 ? "1 apartado próximo a vencer" : `${count} apartados próximos a vencer`, clear: "Apartados próximos a vencer", href: "/admin/avisos", action: "Ver apartados" },
  confirmed: { title: (count) => count === 1 ? "1 pedido confirmado por preparar" : `${count} pedidos confirmados por preparar`, clear: "Pedidos confirmados por preparar", href: "/admin/pedidos?estado=confirmed", action: "Ver pedidos" },
  dispatch: { title: (count) => count === 1 ? "1 pedido espera la firma del delivery" : `${count} pedidos esperan la firma del delivery`, clear: "Pedidos por firmar", href: "/admin/despacho", action: "Ver paquetes" },
  settlements: { title: (count) => count === 1 ? "1 pedido cobrado sin cuadrar" : `${count} pedidos cobrados sin cuadrar`, clear: "Cuadres de delivery", href: "/admin/cuadres", action: "Ver cuadres" },
  asked: { title: (count) => count === 1 ? "1 cliente pidió un cambio en la web" : `${count} clientes pidieron un cambio en la web`, clear: "Cambios pedidos en la web", href: "/admin/devoluciones", action: "Ver cambios" },
  returns: { title: (count) => count === 1 ? "1 cambio o devolución por recibir en la tienda" : `${count} cambios o devoluciones por recibir en la tienda`, clear: "Cambios y devoluciones por recibir", href: "/admin/devoluciones", action: "Ver cambios" },
  fast: { title: (count) => count === 1 ? "1 producto se está agotando rápido" : `${count} productos se están agotando rápido`, clear: "Mercancía que se agota rápido", href: "/admin/existencias?ver=rapido", action: "Ver productos" },
  low: { title: (count) => count === 1 ? "1 artículo con poca existencia" : `${count} artículos con poca existencia`, clear: "Mercancía con poca existencia", href: "/admin/existencias?ver=poca", action: "Ver artículos" },
  idle: { title: (count) => count === 1 ? "1 producto lleva un mes o más sin venderse" : `${count} productos llevan un mes o más sin venderse`, clear: "Mercancía sin venderse", href: "/admin/existencias?ver=quietos", action: "Ver productos" },
  hot: { title: (count) => count === 1 ? "1 producto entre los más vendidos" : `${count} productos entre los más vendidos`, clear: "Los más vendidos", href: "/admin/existencias?ver=vendidos", action: "Ver productos" },
};

let waiting: { at: number; list: Promise<WaitingCustomer[]> } | null = null;
/** Leer WhaTicket tarda: se pregunta cada 3 minutos, o al momento con "fresh". */
export function loadWaiting(fresh = false) {
  if (!waiting || fresh || Date.now() - waiting.at > 180_000) {
    const list = (async () => {
      const { auth } = getSupabaseBrowserClient()!;
      const ask = (token: string) => fetch(`/api/waiting-customers${fresh ? "?fresh" : ""}`, { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" })
        .catch(() => { throw new TemporaryError("No hay conexión con la tienda en este momento. Se intentará otra vez solo."); });
      const renewing = "Se está renovando tu sesión. Se intentará otra vez solo.";
      const { data } = await auth.getSession();
      // Sin sesión a mano, casi siempre es que la computadora acaba de despertar.
      if (!data.session) throw new TemporaryError(renewing);
      let response = await ask(data.session.access_token);
      if (response.status === 401) {
        const { data: renewed } = await auth.refreshSession();
        if (!renewed.session) throw new TemporaryError(renewing);
        response = await ask(renewed.session.access_token);
        if (response.status === 401) throw new TemporaryError(renewing);
      }
      const result = await response.json().catch(() => ({})) as { customers?: WaitingCustomer[]; error?: string };
      if (!result.customers) throw new (response.status >= 500 ? TemporaryError : Error)(result.error ?? "No se pudieron leer las conversaciones. Inténtalo otra vez.");
      return result.customers;
    })();
    const asked = { at: Date.now(), list };
    waiting = asked;
    // Una falla no se guarda los 3 minutos: se pregunta otra vez a los 30 segundos.
    list.catch(() => { asked.at = Date.now() - 150_000; });
  }
  return waiting.list;
}

/** Las noticias que se arman aquí; lo que ya se vio sale de la base de datos, como en las demás. */
async function topicOf(kind: string, items: NewsTopic["items"]): Promise<NewsTopic> {
  const { data: seen, error } = await getSupabaseBrowserClient()!.from("staff_news_seen").select("keys, seen_at").eq("kind", kind).maybeSingle<{ keys: string[]; seen_at: string }>();
  if (error) throw error;
  return { kind, items, unseen: items.filter((item) => !seen?.keys?.includes(item.key)).length, seen_at: seen?.seen_at ?? null };
}
/** Lo último que se supo de WhatsApp. */
let lastWaiting: WaitingCustomer[] | null = null;
/** WhaTicket puede tardar un minuto: las demás noticias no lo esperan. Sale lo último que se supo, y al llegar lo nuevo se avisa para ponerlo. */
async function waitingTopic(): Promise<NewsTopic | null> {
  const before = lastWaiting;
  const asked = loadWaiting().then((list) => { lastWaiting = list; return list; });
  const now = await Promise.race([asked, new Promise<null>((resolve) => window.setTimeout(resolve, 300, null))]);
  if (!now) void asked.then((list) => { if (JSON.stringify(list) !== JSON.stringify(before)) window.dispatchEvent(new Event("winkel-news")); }, (error: unknown) => reportBackground("No se pudieron leer los clientes que esperan.", error));
  const list = now ?? before;
  if (!list) return null;
  const items = list.map((customer) => ({ key: `${customer.id}:${customer.since}`, label: customer.name }));
  return { kind: "waiting", items, unseen: items.length, seen_at: null };
}
/** Los cambios que el cliente pidió solo, sin una vendedora. */
async function askedTopic() {
  const { data, error } = await getSupabaseBrowserClient()!.from("order_returns").select("id, number, customers(first_name)").eq("status", "requested").eq("source", "web").order("number")
    .returns<{ id: string; number: number; customers: { first_name: string } | null }[]>();
  if (error) throw error;
  return topicOf("asked", data.map((asked) => ({ key: asked.id, label: `N.º ${asked.number}${asked.customers ? ` · ${asked.customers.first_name}` : ""}` })));
}

/** Los reportes de los clientes que nadie ha resuelto. Solo le llegan al administrador principal. */
async function problemsTopic() {
  const { data, error } = await getSupabaseBrowserClient()!.from("problem_reports").select("id, number, customer_name").is("resolved_at", null).order("number", { ascending: false }).limit(200)
    .returns<{ id: string; number: number; customer_name: string | null }[]>();
  if (error) throw error;
  return topicOf("problems", data.map((report) => ({ key: report.id, label: `N.º ${report.number}${report.customer_name ? ` · ${report.customer_name}` : ""}` })));
}

/** Lo que lleva 30 días o más sin venderse. Cada mes que siga igual, se avisa otra vez. */
export type IdleProduct = { id: string; name: string; stock: number; days: number; sold_at: string | null; tied: number | null };
async function idleTopic() {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("idle_products");
  if (error) throw error;
  return topicOf("idle", (data as IdleProduct[]).map(({ id, name, days }) => ({ key: `${id}:${Math.floor(days / 30)}`, label: name })));
}

/** Lo que contestó el equipo cuando Winky preguntó por qué no trabajaba. Solo le llega al administrador principal. */
async function excusesTopic(): Promise<NewsTopic> {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("pending_excuses");
  if (error) throw error;
  const items = (data as { id: string; name: string }[]).map(({ id, name }) => ({ key: id, label: name }));
  return { kind: "excuses", items, unseen: items.length, seen_at: null };
}

/** Quién es el administrador principal no cambia mientras se trabaja: se pregunta una vez por persona. */
let owner: { id: string; is: Promise<boolean> } | null = null;
async function isOwner() {
  const supabase = getSupabaseBrowserClient()!;
  const { data: auth } = await supabase.auth.getSession();
  const id = auth.session?.user.id ?? "";
  if (owner?.id !== id) {
    owner = { id, is: (async () => {
      const { data, error } = await supabase.from("profiles").select("is_owner").eq("id", id).maybeSingle<{ is_owner: boolean }>();
      if (error) owner = null;
      return data?.is_owner === true;
    })() };
  }
  return owner.is;
}

/** El panel y Novedades la piden casi a la vez: se comparte la misma respuesta. */
let latest: { at: number; news: Promise<NewsTopic[]> } | null = null;
export function loadNews(shared = false): Promise<NewsTopic[]> {
  if (!shared || !latest || Date.now() - latest.at > 1000) latest = { at: Date.now(), news: readNews() };
  return latest.news;
}

async function readNews(): Promise<NewsTopic[]> {
  const [{ data, error }, owns] = await Promise.all([getSupabaseBrowserClient()!.rpc("staff_news"), isOwner()]);
  if (error) throw error;
  const all = data as NewsTopic[];
  // «dispatch» solo les llega a quienes empacan: a los demás no se les avisa de un pedido confirmado.
  const packs = all.some((topic) => topic.kind === "dispatch");
  // Después de confirmado ya lo tiene la empacadora en las manos: no se le vuelve a avisar.
  const topics = all.filter((topic) => topic.kind !== "dispatch" && (packs || topic.kind !== "confirmed"));
  const has = (kind: string) => topics.some((topic) => topic.kind === kind);
  // «due» solo les sale a quienes atienden clientes, y «payments», a la administración.
  const extra = await Promise.allSettled([...(has("due") ? [waitingTopic(), askedTopic()] : []), ...(has("payments") ? [idleTopic()] : []), ...(owns ? [problemsTopic(), excusesTopic()] : [])]);
  for (const result of extra) {
    if (result.status === "fulfilled") {
      if (result.value) topics.push(result.value);
    } else reportBackground("No se pudo cargar una de las noticias.", result.reason);
  }
  const order = Object.keys(newsTopics);
  return topics.filter((topic) => topic.kind in newsTopics).sort((first, second) => order.indexOf(first.kind) - order.indexOf(second.kind));
}
