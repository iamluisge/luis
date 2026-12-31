"use client";

import { createClient } from "@supabase/supabase-js";

/**
 * La copia de práctica: otra página y otra base de datos, con todo inventado. Es la que revisan Google Play y App Store,
 * para que puedan probarlo todo sin ver a ningún cliente. Estos usuarios solo existen allá.
 */
const site = "https://winkel-practica.vercel.app";
const database = "https://xpxuarrnaywzkompwpkr.supabase.co";
// Es la llave pública, la que lleva cualquier página. No abre nada por sí sola.
const publicKey = "sb_publishable_WX1lcbmHUfP3zO79EWJnOA_pKdLOtRe";
const accounts: Record<string, string> = {
  "google.cliente": "google.cliente@example.com",
  "google.personal": "google.personal@personal.winkel.com.do",
  "google.delivery": "google.delivery@personal.winkel.com.do",
};

export const isPracticeUser = (login: string) => process.env.NEXT_PUBLIC_PRACTICE !== "1" && Object.hasOwn(accounts, login.trim().toLowerCase());

/** Comprueba la contraseña en la copia y la abre con la sesión ya iniciada. Devuelve el error si no pudo. */
export async function openPractice(login: string, password: string) {
  const user = login.trim().toLowerCase();
  const client = createClient(database, publicKey, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "winkel-practica" } });
  const { data, error } = await client.auth.signInWithPassword({ email: accounts[user], password });
  if (error) return error;
  const { access_token, refresh_token, expires_in, token_type } = data.session;
  // Va después de "#": el navegador no se lo manda a ningún servidor.
  const session = new URLSearchParams({ access_token, refresh_token, expires_in: String(expires_in), token_type });
  window.location.assign(`${site}${user === "google.cliente" ? "/" : "/admin"}?app=android#${session}`);
  return null;
}
