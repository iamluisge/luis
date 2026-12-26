"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";

const rememberKey = "winkel-remember-session";
const emailKey = "winkel-account-email";

let client: SupabaseClient | null | undefined;

export function shouldRememberSession() {
  return window.localStorage.getItem(rememberKey) !== "0";
}

export function getRememberedEmail() {
  return window.localStorage.getItem(emailKey) ?? "";
}

// Solo se recuerda el correo. La contraseña nunca se guarda aquí: de eso se
// encarga el gestor de contraseñas del navegador.
export function setRememberSession(remember: boolean, email: string) {
  window.localStorage.setItem(rememberKey, remember ? "1" : "0");
  if (remember) window.localStorage.setItem(emailKey, email);
  else window.localStorage.removeItem(emailKey);
}

// Con "recordar" la sesión sobrevive al cierre del navegador (localStorage);
// sin ella termina al cerrar la pestaña (sessionStorage).
const sessionStore = {
  getItem: (key: string) => typeof window === "undefined"
    ? null
    : window.sessionStorage.getItem(key) ?? window.localStorage.getItem(key),
  setItem: (key: string, value: string) => {
    if (typeof window === "undefined") return;
    const remember = shouldRememberSession();
    (remember ? window.localStorage : window.sessionStorage).setItem(key, value);
    (remember ? window.sessionStorage : window.localStorage).removeItem(key);
  },
  removeItem: (key: string) => {
    if (typeof window === "undefined") return;
    window.sessionStorage.removeItem(key);
    window.localStorage.removeItem(key);
  },
};

export function getSupabaseBrowserClient() {
  if (client !== undefined) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  client = url && key
    ? createClient(url, key, {
        auth: {
          autoRefreshToken: true,
          detectSessionInUrl: true,
          persistSession: true,
          storage: sessionStore,
        },
      })
    : null;

  return client;
}
