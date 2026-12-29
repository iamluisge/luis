import type { SupabaseClient } from "@supabase/supabase-js";
import { randomUUID } from "node:crypto";
import { publicSite } from "@/lib/deliveries";
import { emailAccount } from "@/lib/email";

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
  await emailAccount(client, account, `${kind}-${account}-${Date.now()}`, letter.subject, `${letter.text}\n\n${link}\n\n${letter.end}`, page(letter, link));
}

/** El diseño del correo: siempre oscuro, y con tablas porque es lo que entienden todos los correos. Las fotos se cargan de la página. */
function page(letter: (typeof letters)[keyof typeof letters], link: string) {
  return `<!DOCTYPE html>
<html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="color-scheme" content="dark"><meta name="supported-color-schemes" content="dark"><title>${letter.subject}</title>
<style>:root { color-scheme: dark; supported-color-schemes: dark; }</style></head>
<body style="margin:0;padding:0;background:#07071a">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#07071a" style="background:#07071a"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px"><tr><td bgcolor="#e11d48" style="padding:2px;border-radius:28px;background-color:#e11d48;background-image:linear-gradient(120deg,#ff1744,#7a1bff 50%,#1e8bff);box-shadow:0 0 44px rgba(47,139,255,.45)">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" bgcolor="#0b0b22" style="border-radius:26px;overflow:hidden;background-color:#0b0b22;background-image:linear-gradient(160deg,#2a0716,#0b0b22 45%,#071c46)">
<tr><td style="line-height:0"><img src="${publicSite()}/correo/portada.jpg" width="516" alt="Winkel" style="display:block;width:100%;height:auto;border:0;border-radius:26px 26px 0 0;color:#ffffff;font:bold 30px Arial,sans-serif;text-align:center"></td></tr>
<tr><td align="center" style="padding:30px 26px 34px;font-family:'Trebuchet MS',Verdana,Arial,sans-serif;text-align:center">
<p style="margin:0 0 10px;color:#5cc8ff;font-size:12px;font-weight:bold;letter-spacing:4px">WINKEL</p>
<h1 style="margin:0 0 14px;color:#ffffff;font-size:28px;line-height:1.2">${letter.title}</h1>
<p style="margin:0 0 28px;color:#d5dcff;font-size:17px;line-height:1.55">${letter.text}</p>
<table role="presentation" align="center" cellpadding="0" cellspacing="0"><tr><td bgcolor="#e11d48" style="border-radius:999px;background-color:#e11d48;background-image:linear-gradient(100deg,#ff1744,#a21caf 52%,#1e6bff);box-shadow:0 0 28px rgba(255,45,90,.6)"><a href="${link.replace(/&/g, "&amp;")}" style="display:inline-block;padding:18px 36px;color:#ffffff;font-size:18px;font-weight:bold;text-decoration:none">${letter.button} &rarr;</a></td></tr></table>
<p style="margin:28px 0 0;color:#9aa6d6;font-size:13px;line-height:1.55">${letter.end}</p>
</td></tr></table>
</td></tr></table>
</td></tr></table>
</body></html>`;
}
