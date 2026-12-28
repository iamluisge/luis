/** El color y el símbolo de cada aviso: los mismos en Novedades y cuando Winky lo anuncia. Todos se leen con letra blanca encima. */
export type NewsLook = { color: string; icon: string };

export const newsLooks: Record<string, NewsLook> = {
  // Triángulo de alerta.
  problems: { color: "#c8102e", icon: "M12 3 2 20.5h20L12 3ZM12 10v4.5M12 17.6h.01" },
  // Burbuja de mensaje.
  message: { color: "#1d4ed8", icon: "M4 4.5h16a1.5 1.5 0 0 1 1.500 1.500v10a1.500 1.500 0 0 1-1.500 1.500H11l-5 4v-4H4A1.500 1.500 0 0 1 2.500 16V6A1.500 1.500 0 0 1 4 4.500ZM7 9.500h10M7 13h6" },
  // Sobre: los correos del día o del mes se están acabando.
  quota: { color: "#111827", icon: "M3 5.500h18v13H3v-13ZM3 6l9 7 9-7" },
  // Chispa: la inteligencia artificial se quedó sin créditos.
  ai: { color: "#581c87", icon: "M11 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6ZM18.500 15.500v5M16 18h5" },
  // Caja con un brillo: volvió.
  back: { color: "#0369a1", icon: "M3 9.500 11 6l8 3.500v8L11 21l-8-3.500v-8ZM3 9.500l8 3.500 8-3.500M11 13v8M19.500 2v4M17.500 4h4" },
  // Persona con un signo de pregunta.
  excuses: { color: "#12338f", icon: "M9 11.500a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM2 21c0-4 3-6.500 7-6.500 2 0 3.700.6 5 1.700M17 6.500a2.300 2.300 0 1 1 3.300 2c-.7.4-1 .9-1 1.700M19.300 13h.01" },
  // Billete.
  payments: { color: "#15803d", icon: "M2.500 6h19v12h-19V6ZM12 8.800v6.400M14 10c-.4-.7-1.100-1-2-1-1.100 0-2 .5-2 1.500 0 2 4 1 4 3 0 1-.9 1.500-2 1.500-.9 0-1.600-.3-2-1M5.500 12h.01M18.500 12h.01" },
  // Reloj.
  waiting: { color: "#c2410c", icon: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3.500 2" },
  // Caja con una equis.
  undelivered: { color: "#7c2d12", icon: "M3 7.500 12 3l9 4.500v9L12 21l-9-4.500v-9ZM9 9.500l6 6M15 9.500l-6 6" },
  // Camión.
  deliveries: { color: "#0e7490", icon: "M2 6h12v10H2V6ZM14 9.500h4l3.500 3.500v3H14V9.500ZM6.500 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17.500 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z" },
  // Dos burbujas.
  replies: { color: "#0f766e", icon: "M2.500 4h12v8.500H8L4.500 15.500v-3h-2V4ZM17.500 8.500h4V17h-2v3L16 17h-5.500v-1.500M6 8.300l1.800 1.700L11 6.800" },
  // Camino entre dos puntos.
  routes: { color: "#4338ca", icon: "M6 21s-3.500-3.300-3.500-6a3.500 3.500 0 0 1 7 0c0 2.700-3.500 6-3.500 6ZM6 15h.01M18 11s-3.500-3-3.500-5.500a3.500 3.500 0 0 1 7 0C21.500 8 18 11 18 11ZM18 5.500h.01M9.500 21H17a2.500 2.500 0 0 0 0-5h-3a2.500 2.500 0 0 1 0-5h4" },
  // Reloj de arena.
  due: { color: "#854d0e", icon: "M6 3h12M6 21h12M7.500 3v3.500L12 12l4.500-5.500V3M7.500 21v-3.500L12 12l4.500 5.500V21" },
  // Lista marcada.
  confirmed: { color: "#4d7c0f", icon: "M8.500 4.500H5V21h14V4.500h-3.500M8.500 3h7v3.500h-7V3ZM8.500 13.500l2.500 2.500 4.500-5" },
  // Pluma que firma.
  dispatch: { color: "#6d28d9", icon: "m4 16.500 1-4L15.500 2l3.500 3.500L8.500 16 4 16.500ZM13 4.500 16.500 8M3 21c2.500-2 4-2 5.500 0 1.500-2 3-2 4.500 0 1.500-1.500 4-1.500 8 0" },
  // Calculadora.
  settlements: { color: "#065f46", icon: "M5 2.500h14v19H5v-19ZM8 6h8v3.500H8V6ZM8.500 13h.01M12 13h.01M15.500 13h.01M8.500 17h.01M12 17h.01M15.500 17h.01" },
  // Flechas que se cruzan.
  asked: { color: "#be185d", icon: "M4 8.500h15M15 4.500l4 4-4 4M20 15.500H5M9 11.500l-4 4 4 4" },
  // Flecha que regresa.
  returns: { color: "#1e3a8a", icon: "M8.500 4 3.500 9l5 5M3.500 9H15a5.500 5.500 0 0 1 0 11H8" },
  // Rayo.
  fast: { color: "#a21caf", icon: "M13.500 2 4 14h7l-1 8 9.500-12h-7l1-8Z" },
  // Barras que bajan.
  low: { color: "#475569", icon: "M3 21h18M5.500 21V8h3v13M10.500 21v-8h3v8M15.500 21v-4h3v4M13 4l6 6M19 6v4h-4" },
  // Luna: la mercancía dormida.
  idle: { color: "#9f1239", icon: "M20 14.5A8.5 8.5 0 1 1 10 3.5a7 7 0 0 0 10 11ZM14.5 4.5h5l-5 5h5" },
  // Llama.
  hot: { color: "#b45309", icon: "M12 21.500c-4 0-6.500-2.700-6.500-6.200C5.500 11 9 9.500 9 5c0-1 0-2-.3-2.800C13 3.500 15 7 14.500 10c1 0 1.800-.8 2-2 1.500 1.700 2.300 4 2.300 6.500 0 4.200-2.800 7-6.800 7ZM12 21.500c-1.600 0-2.700-1.200-2.700-2.800 0-2 1.700-2.700 2.700-4.700 1.200 1.500 2.700 2.700 2.700 4.700 0 1.600-1.100 2.800-2.700 2.800Z" },
};
/** Varias novedades distintas a la vez. */
export const mixedLook: NewsLook = { color: "#7d0a1b", icon: "M6 17V11a6 6 0 0 1 12 0v6l1.500 2h-15L6 17ZM10 21.500h4" };
export const lookOf = (kind: string) => newsLooks[kind] ?? mixedLook;

/** Así empiezan los mensajes que escribe el sistema (report_problem lib/email-quota.ts y lib/openai-credit.ts). */
export const quotaStart = "Correos de la tienda: ";
export const aiStart = "Inteligencia artificial: ";
/** Los créditos y los correos que se acaban no van entre los mensajes: salen en su propio cartel. */
export const isCreditAlert = (body: string | null) => ["quota", "ai"].includes(messageKind(body));
export const messageKinds: Record<string, string> = { problems: "Reporte de la página", quota: "Límite de correos", ai: "Inteligencia artificial", message: "Mensaje interno", back: "Artículo que volvió" };
/** Qué es cada fila de "Mensajes": un reporte de la página no se ve igual que un mensaje de un compañero. */
export const messageKind = (body: string | null) => !body ? "back" : /^Problema reportado en la página/.test(body) ? "problems" : body.startsWith(quotaStart) ? "quota" : body.startsWith(aiStart) ? "ai" : "message";

/** Lo ya visto o resuelto, sea lo que sea: el color de cada tipo es solo para lo que falta atender. */
export const seenColor = "#6b7280";
