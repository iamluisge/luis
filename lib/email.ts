import type { SupabaseClient } from "@supabase/supabase-js";

/** Solo en el servidor. */
export const hasEmail = () => Boolean(process.env.RESEND_API_KEY && process.env.EMAIL_FROM);

/** Escribe al correo de una cuenta. "key" evita que el mismo aviso salga dos veces. */
export async function emailAccount(client: SupabaseClient, profileId: string, key: string, subject: string, text: string, html?: string) {
  const { data: account, error } = await client.auth.admin.getUserById(profileId);
  if (error) throw error;
  if (!account.user.email) return;
  const response = await fetch("https://api.resend.com/emails", {
    method: "POST",
    headers: { Authorization: `Bearer ${process.env.RESEND_API_KEY}`, "Content-Type": "application/json", "Idempotency-Key": key },
    signal: AbortSignal.timeout(15_000),
    body: JSON.stringify({ from: process.env.EMAIL_FROM, to: account.user.email, subject, text, ...(html ? { html } : {}) }),
  });
  if (!response.ok) throw new Error(`Resend HTTP ${response.status}: ${await response.text()}`);
}
