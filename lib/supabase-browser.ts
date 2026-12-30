"use client";

import { createClient, type SupabaseClient } from "@supabase/supabase-js";
import { limitedFetch } from "@/lib/limited-fetch";

const rememberKey = "winkel-remember-session";
const accountsKey = "winkel-saved-accounts";

// "token" es la llave de la sesión que se cerró en este dispositivo: permite volver
// a entrar sin contraseña. Vacía, hay que escribirla. La contraseña nunca se guarda.
export type SavedAccount = { email: string; name: string; token: string };

let client: SupabaseClient | null | undefined;
let sessionKey = "";

export function shouldRememberSession() {
  return window.localStorage.getItem(rememberKey) !== "0";
}

export function setRememberSession(remember: boolean) {
  window.localStorage.setItem(rememberKey, remember ? "1" : "0");
}

export function getSavedAccounts(): SavedAccount[] {
  try {
    const saved: unknown = JSON.parse(window.localStorage.getItem(accountsKey) ?? "[]");
    return Array.isArray(saved) ? saved : [];
  } catch {
    return [];
  }
}

export function forgetAccount(email: string) {
  const accounts = getSavedAccounts().filter((account) => account.email !== email);
  window.localStorage.setItem(accountsKey, JSON.stringify(accounts));
  return accounts;
}

export function saveAccount(account: SavedAccount) {
  const name = account.name || getSavedAccounts().find((saved) => saved.email === account.email)?.name || "";
  const accounts = [{ ...account, name }, ...forgetAccount(account.email)];
  window.localStorage.setItem(accountsKey, JSON.stringify(accounts));
  return accounts;
}

// Con "recordar", la sesión se retira de la página pero no se anula en Supabase,
// para poder elegir la cuenta de la lista. Sin "recordar", se anula.
export async function signOutOfDevice(supabase: SupabaseClient, name: string) {
  await sayGone(supabase);
  const { data } = await supabase.auth.getSession();
  const email = data.session?.user.email;
  if (data.session && email && shouldRememberSession()) {
    saveAccount({ email, name, token: data.session.refresh_token });
    sessionStore.removeItem(sessionKey);
    return;
  }
  if (email) forgetAccount(email);
  const { error } = await supabase.auth.signOut({ scope: "local" });
  if (error) throw error;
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

/** En Asistencia deja de salir conectado en el momento. Si no hay internet, no detiene la salida: sale solo a los dos minutos. */
const sayGone = (supabase: SupabaseClient) => Promise.race([supabase.rpc("staff_here", { p_here: false }), new Promise((done) => window.setTimeout(done, 2000))]);

/** La sesión se cierra de verdad: la cuenta queda en la lista, pero hay que escribir la contraseña. */
export async function closeSession(supabase: SupabaseClient, name: string) {
  await sayGone(supabase);
  const { data } = await supabase.auth.getSession();
  const email = data.session?.user.email;
  if (email && shouldRememberSession()) saveAccount({ email, name, token: "" });
  const { error } = await supabase.auth.signOut({ scope: "local" });
  // Aunque no haya internet, aquí no se queda abierta.
  if (error) console.warn("No se pudo avisar que se cerró la sesión.", error);
  sessionStore.removeItem(sessionKey);
}

export function getSupabaseBrowserClient() {
  if (client !== undefined) return client;

  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  // Es el nombre que Supabase usa por defecto; aquí hace falta conocerlo.
  if (url) sessionKey = `sb-${new URL(url).hostname.split(".")[0]}-auth-token`;
  if (url && typeof window !== "undefined") {
    // Si la sesión se cierra en otra pestaña, esta no debe seguir abierta.
    window.addEventListener("storage", (event) => {
      if (event.key === sessionKey && event.newValue === null) window.location.reload();
    });
  }

  client = url && key
    ? createClient(url, key, {
        global: { fetch: limitedFetch },
        auth: {
          autoRefreshToken: true,
          detectSessionInUrl: true,
          persistSession: true,
          storage: sessionStore,
          storageKey: sessionKey,
        },
      })
    : null;

  return client;
}

/** Comprueba la contraseña aparte, sin tocar la sesión abierta. */
export async function isMyPassword(email: string, password: string) {
  const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const checker = createClient(process.env.NEXT_PUBLIC_SUPABASE_URL!, key!, { auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false, storageKey: "winkel-comprobar" } });
  const { error } = await checker.auth.signInWithPassword({ email, password });
  if (!error) await checker.auth.signOut({ scope: "local" });
  else if (error.code !== "invalid_credentials") throw error;
  return !error;
}
