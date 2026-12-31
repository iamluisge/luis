import type { SupabaseClient } from "@supabase/supabase-js";
import { plainLetter } from "@/lib/email-look";
import { watchQuota } from "@/lib/email-quota";

/** Solo en el servidor. */
export const hasEmail = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** "content" en base64. */
export type EmailFile = { filename: string; content: string };

/** Escribe al correo de una cuenta. "key" evita que el mismo aviso salga dos veces. */
export async function emailAccount(client: SupabaseClient, profileId: string, key: string, subject: string, text: string, html?: string, attachments?: EmailFile[]) {
  const { data: account, error } = await client.auth.admin.getUserById(profileId);
  if (error) throw error;
  if (account.user.email) await emailAddress(client, account.user.email, key, subject, text, html, attachments);
}

/** Sin "html" sale el mismo texto con el diseño de Winkel. */
export async function emailAddress(client: SupabaseClient, to: string, key: string, subject: string, text: string, html = plainLetter(subject, text), attachments: EmailFile[] = []) {
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": key },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to, subject, text, html, ...(attachments.length > 0 ? { attachments } : {}) }),
  });
  const failure = response.ok ? "" : await response.text();
  await watchQuota(client, response.headers, /(daily|monthly)_quota_exceeded/.exec(failure)?.[0] ?? null);
  if (!response.ok) throw new Error(`Resend HTTP ${response.status}: ${failure}`);
}
