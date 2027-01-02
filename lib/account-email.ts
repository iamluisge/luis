import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSite } from "@/lib/deliveries";
import { emailAccount } from "@/lib/email";
import { confirmLink } from "@/lib/email-link";
import { letterHtml } from "@/lib/email-look";

/** Solo en el servidor. Los correos de la cuenta salen por el servicio de la tienda: el de prueba de Supabase deja muy pocos por hora. */
const letters = {
  confirm: { subject: "Confirma tu correo en Winkel", title: "¡Ya casi eres de Winkel!", text: "Toca el botón para confirmar tu correo y terminar de crear tu cuenta. Winky te está esperando.", button: "Confirmar mi correo", end: "Si no creaste esta cuenta, no hagas nada." },
  recover: { subject: "Cambia tu contraseña de Winkel", title: "¿Olvidaste tu contraseña?", text: "Toca el botón para poner una contraseña nueva en tu cuenta de Winkel.", button: "Cambiar mi contraseña", end: "El enlace vence en 1 hora. Si no lo pediste, no hagas nada: tu contraseña sigue igual." },
} as const;

export async function sendAccountLink(client: SupabaseClient, account: string, kind: keyof typeof letters) {
  const letter = letters[kind];
  const { data: found, error } = await client.auth.admin.getUserById(account);
  if (error || !found.user.email) throw error ?? new Error("La cuenta no tiene correo.");
  const { email } = found.user;
  let link = confirmLink(account, email);
  if (kind === "recover") {
    const { data: made, error: linkError } = await client.auth.admin.generateLink({ type: "recovery", email, options: { redirectTo: `${publicSite()}/?account=recovery` } });
    if (linkError) throw linkError;
    link = made.properties.action_link;
  }
  await emailAccount(client, account, `${kind}-${account}-${Date.now()}`, letter.subject, `${letter.text}\n\n${link}\n\n${letter.end}`, letterHtml({ title: letter.title, text: letter.text, button: { name: letter.button, link }, end: letter.end }));
}
