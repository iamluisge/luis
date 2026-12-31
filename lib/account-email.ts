import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { publicSite } from "@/lib/deliveries";
import { emailAccount } from "@/lib/email";
import { letterHtml } from "@/lib/email-look";

/** Solo en el servidor. Los correos de la cuenta salen por el servicio de la tienda: el de prueba de Supabase deja muy pocos por hora. */
const letters = {
  confirm: { back: "verified", subject: "Confirma tu correo en Winkel", title: "¡Ya casi eres de Winkel!", text: "Toca el botón para confirmar tu correo y terminar de crear tu cuenta. Winky te está esperando.", button: "Confirmar mi correo", end: "El enlace vence en 1 hora. Si no creaste esta cuenta, no hagas nada." },
  recover: { back: "recovery", subject: "Cambia tu contraseña de Winkel", title: "¿Olvidaste tu contraseña?", text: "Toca el botón para poner una contraseña nueva en tu cuenta de Winkel.", button: "Cambiar mi contraseña", end: "El enlace vence en 1 hora. Si no lo pediste, no hagas nada: tu contraseña sigue igual." },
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
  await emailAccount(client, account, `${kind}-${account}-${Date.now()}`, letter.subject, `${letter.text}\n\n${link}\n\n${letter.end}`, letterHtml({ title: letter.title, text: letter.text, button: { name: letter.button, link }, end: letter.end }));
}
