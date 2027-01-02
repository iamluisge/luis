import { createHmac, timingSafeEqual } from "node:crypto";
import { publicSite } from "@/lib/deliveries";

/**
 * Solo en el servidor. El enlace que confirma el correo lleva la firma de la tienda. El de Supabase era uno solo por cuenta:
 * al pedir otro, el del correo anterior dejaba de servir, y quien abría ese no podía confirmar. Así sirve cualquiera.
 */
const lasts = 7 * 24 * 3600_000;
/** Después de una hora confirma, pero ya no abre la sesión: hay que escribir la contraseña. */
const entersFor = 3600_000;
// Lleva el correo: si lo cambió, el enlace que se mandó al de antes no confirma el nuevo.
const sign = (account: string, email: string, at: string) => createHmac("sha256", process.env.SUPABASE_SERVICE_ROLE_KEY!).update(`winkel confirmar correo ${account} ${email.toLowerCase()} ${at}`).digest("hex");

export function confirmLink(account: string, email: string) {
  const at = String(Date.now());
  return `${publicSite()}/api/confirm-email?cuenta=${account}&llave=${at}.${sign(account, email, at)}`;
}

/** Nulo si no vale para ese correo. */
export function readConfirmKey(account: string, email: string, key: string) {
  const [, at, signature] = /^(\d{13})\.([0-9a-f]{64})$/.exec(key) ?? [];
  if (!at || Date.now() - Number(at) > lasts || !timingSafeEqual(Buffer.from(signature, "hex"), Buffer.from(sign(account, email, at), "hex"))) return null;
  return { enters: Date.now() - Number(at) < entersFor };
}
