import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { publicSite } from "@/lib/deliveries";
import { emailAccount } from "@/lib/email";

/** Solo en el servidor. Los correos de la cuenta salen por el servicio de la tienda: el de prueba de Supabase deja muy pocos por hora. */
const letters = {
  confirm: { back: "verified", subject: "Confirma tu correo en Winkel", title: "Confirma tu correo", text: "Toca el botón para terminar de crear tu cuenta en Winkel.", button: "Confirmar mi correo", end: "El enlace vence en 1 hora. Si no creaste esta cuenta, no hagas nada." },
  recover: { back: "recovery", subject: "Cambia tu contraseña de Winkel", title: "Cambia tu contraseña", text: "Toca el botón para poner una contraseña nueva en tu cuenta de Winkel.", button: "Cambiar mi contraseña", end: "El enlace vence en 1 hora. Si no lo pediste, no hagas nada: tu contraseña sigue igual." },
} as const;

export async function sendAccountLink(client: SupabaseClient, account: string, kind: keyof typeof letters) {
  const letter = letters[kind];
  const { data: found, error } = await client.auth.admin.getUserById(account);
  if (error || !found.user.email) throw error ?? new Error("La cuenta no tiene correo.");
  const { email } = found.user;
  const options = { redirectTo: `${publicSite()}/?account=${letter.back}` };
  // Para confirmar tiene que ser "signup": los demás enlaces borran la contraseña de una cuenta sin confirmar. La de aquí no se usa si la cuenta ya existe.
  const { data: made, error: linkError } = await client.auth.admin.generateLink(kind === "confirm"
    ? { type: "signup", email, password: randomUUID(), options }
    : { type: "recovery", email, options });
  if (linkError) throw linkError;
  const link = made.properties.action_link;
  await emailAccount(client, account, `${kind}-${account}-${Date.now()}`, letter.subject, `${letter.text}\n\n${link}\n\n${letter.end}`, `<div style="margin:0;padding:32px 16px;background:#f5f3f4;font-family:Arial,Helvetica,sans-serif;color:#111">
<div style="max-width:480px;margin:0 auto;padding:32px 28px;border-radius:20px;background:#fff;text-align:center">
<h1 style="margin:0 0 12px;font-size:24px">${letter.title}</h1>
<p style="margin:0 0 24px;font-size:16px;line-height:1.5;color:#444">${letter.text}</p>
<a href="${link.replace(/&/g, "&amp;")}" style="display:inline-block;padding:16px 32px;border-radius:999px;background:#111;color:#fff;font-size:16px;font-weight:bold;text-decoration:none">${letter.button}</a>
<p style="margin:24px 0 0;font-size:13px;line-height:1.5;color:#777">${letter.end}</p>
</div></div>`);
}
