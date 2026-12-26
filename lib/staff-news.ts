import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Lo que devuelve "staff_news": sin artículos, la noticia ya está lista. */
export type NewsTopic = { kind: string; items: { key: string; label: string }[]; unseen: number; seen_at: string | null };

/** En orden de urgencia: qué dice cada noticia, a dónde lleva y qué dice cuando no queda nada. */
export const newsTopics: Record<string, { title: (count: number) => string; clear: string; href: string; action: string }> = {
  payments: { title: (count) => count === 1 ? "1 pago por confirmar" : `${count} pagos por confirmar`, clear: "Pagos por confirmar", href: "/admin/pagos", action: "Ver pagos" },
  undelivered: { title: (count) => count === 1 ? "1 pedido no se pudo entregar" : `${count} pedidos no se pudieron entregar`, clear: "Pedidos no entregados", href: "/admin/pedidos?estado=packed", action: "Ver pedidos" },
  deliveries: { title: (count) => count === 1 ? "Tienes 1 pedido por entregar" : `Tienes ${count} pedidos por entregar`, clear: "Pedidos por entregar", href: "/admin/entregas", action: "Ver entregas" },
  replies: { title: (count) => count === 1 ? "1 cliente quiere su pedido de hoy" : `${count} clientes quieren su pedido de hoy`, clear: "Respuestas de clientes", href: "/admin/avisos", action: "Ver clientes" },
  routes: { title: (count) => count === 1 ? "Hoy se confirman los pedidos de 1 ruta" : `Hoy se confirman los pedidos de ${count} rutas`, clear: "Rutas de hoy", href: "/admin/avisos", action: "Ver rutas" },
  due: { title: (count) => count === 1 ? "1 apartado próximo a vencer" : `${count} apartados próximos a vencer`, clear: "Apartados próximos a vencer", href: "/admin/avisos", action: "Ver apartados" },
  confirmed: { title: (count) => count === 1 ? "1 pedido confirmado por preparar" : `${count} pedidos confirmados por preparar`, clear: "Pedidos confirmados por preparar", href: "/admin/pedidos?estado=confirmed", action: "Ver pedidos" },
  dispatch: { title: (count) => count === 1 ? "1 pedido empacado por entregar al delivery" : `${count} pedidos empacados por entregar al delivery`, clear: "Pedidos por entregar al delivery", href: "/admin/despacho", action: "Ver paquetes" },
  settlements: { title: (count) => count === 1 ? "1 pedido cobrado sin cuadrar" : `${count} pedidos cobrados sin cuadrar`, clear: "Cuadres de delivery", href: "/admin/cuadres", action: "Ver cuadres" },
  returns: { title: (count) => count === 1 ? "1 cambio o devolución por recibir en la tienda" : `${count} cambios o devoluciones por recibir en la tienda`, clear: "Cambios y devoluciones por recibir", href: "/admin/devoluciones", action: "Ver cambios" },
  fast: { title: (count) => count === 1 ? "1 producto se está agotando rápido" : `${count} productos se están agotando rápido`, clear: "Mercancía que se agota rápido", href: "/admin/existencias?ver=rapido", action: "Ver productos" },
  low: { title: (count) => count === 1 ? "1 artículo con poca existencia" : `${count} artículos con poca existencia`, clear: "Mercancía con poca existencia", href: "/admin/existencias?ver=poca", action: "Ver artículos" },
  hot: { title: (count) => count === 1 ? "🔥 1 producto entre los más vendidos" : `🔥 ${count} productos entre los más vendidos`, clear: "🔥 Los más vendidos", href: "/admin/existencias?ver=vendidos", action: "Ver productos" },
};

export async function loadNews(): Promise<NewsTopic[]> {
  const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_news");
  if (error) throw error;
  const order = Object.keys(newsTopics);
  return (data as NewsTopic[]).filter((topic) => topic.kind in newsTopics).sort((first, second) => order.indexOf(first.kind) - order.indexOf(second.kind));
}
