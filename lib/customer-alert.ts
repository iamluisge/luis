/** Las alertas al cliente: su código cancelado o un pedido cancelado. Salen igual en la foto de WhatsApp y en el correo. */
export type CustomerAlert = { kind: "cancelled"; permanent: boolean; badge: string } | { kind: "strike"; several: boolean; badge: string; /** Cuántos pedidos le han cancelado, de 3. */ total: number };
export const alertReasons = ["Pedidos no recibidos", "Reservas perdidas", "Compromisos incumplidos"];
export const strikeReason = "Lo cancelamos por irresponsabilidad: no se cumplió con lo acordado.";

/** Sale de lo mismo que dice el mensaje escrito, que lo arma la base de datos: tell_customer_about_code y cancel_code_after_cancelled_orders. */
export function customerAlert(kind: string, body: string, [name, what]: string[]): CustomerAlert | null {
  if (kind === "cancelled") return { kind, permanent: body.includes("definitiva"), badge: `${name} · ${what}` };
  const total = Number(/Llevas \*(\d) de 3\*/.exec(body)?.[1]);
  return kind === "strike" && total ? { kind, several: /\sy\s/.test(what), badge: `N.º ${what}`, total } : null;
}
export const alertTitle = (alert: CustomerAlert) => alert.kind === "cancelled" ? "¡ALERTA!" : alert.several ? "Pedidos cancelados" : "Pedido cancelado";
