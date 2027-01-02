import { createHmac, timingSafeEqual } from "node:crypto";

/** Solo en el servidor. La prueba de que esta página fue la que creó la cuenta (o supo su contraseña): con ella entra sola al confirmarse el correo en otro equipo. */
const lasts = 2 * 3600_000;
const sign = (account: string, at: string) => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(`winkel entrar al confirmar ${account} ${at}`).digest("hex");

export function ticketFor(account: string) {
  const at = String(Date.now());
  return `${at}.${sign(account, at)}`;
}

export function isTicketOf(account: string, ticket: unknown) {
  const [, at, signature] = typeof ticket === "string" && /^(\d{13})\.([0-9a-f]{64})$/.exec(ticket) || [];
  if (!at || !signature || Date.now() - Number(at) > lasts) return false;
  return timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(account, at), "hex"));
}
