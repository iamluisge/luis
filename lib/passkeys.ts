import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** El rostro o la huella los reconoce el propio dispositivo: a Winkel nunca le llega la cara de nadie, solo una llave. */
let ready: Promise<boolean> | null = null;

/** Si este dispositivo reconoce a su dueño y la función está encendida en Supabase. */
export function faceLoginReady() {
  ready ??= (async () => {
    try {
      if (!getSupabaseBrowserClient() || !window.PublicKeyCredential || !await PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable()) return false;
      const key = process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY || process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
      const response = await fetch(`${process.env.NEXT_PUBLIC_SUPABASE_URL}/auth/v1/settings`, { headers: { apikey: key! } });
      return response.ok && (await response.json() as { passkeys_enabled?: boolean }).passkeys_enabled === true;
    } catch {
      // Sin internet no se ofrece ahora, pero se vuelve a preguntar la próxima vez.
      ready = null;
      return false;
    }
  })();
  return ready;
}

const usedKey = "winkel-entra-con-rostro";
const leftKey = "winkel-acaba-de-salir";

/** Recuerda si en este dispositivo se entra con el rostro, para ofrecerlo solo la próxima vez. */
export function rememberFace(used: boolean) {
  if (used) window.localStorage.setItem(usedKey, "si");
  else window.localStorage.removeItem(usedKey);
}
/** Quien acaba de cerrar su sesión no quiere que le pidan el rostro en ese momento. */
export const justLeft = () => window.sessionStorage.setItem(leftKey, "si");
/** Si el reconocimiento facial se abre solo al llegar a «Iniciar sesión». A quien sacó Winky por inactividad, no. */
export function faceOpensAlone() {
  const left = window.sessionStorage.getItem(leftKey);
  window.sessionStorage.removeItem(leftKey);
  return !left && window.localStorage.getItem(usedKey) === "si" && new URLSearchParams(window.location.search).get("account") !== "inactividad";
}

/** Qué pasó cuando el dispositivo o el servidor no lo aceptaron. */
export function faceError(error: unknown, entering: boolean) {
  const { name, code, status, cause } = error as { name?: string; code?: string; status?: number; cause?: { name?: string } };
  if (code === "ERROR_AUTHENTICATOR_PREVIOUSLY_REGISTERED" || cause?.name === "InvalidStateError") return "Este dispositivo ya lo tiene activado.";
  if (code === "webauthn_credential_not_found") return "Ese acceso se quitó de tu cuenta. Entra con tu contraseña y actívalo otra vez.";
  if (status === 429) return "Hubo demasiados intentos. Espera un momento y vuelve a intentarlo.";
  if (name === "NotAllowedError" || cause?.name === "NotAllowedError" || code === "ERROR_CEREMONY_ABORTED") return entering
    ? "No se reconoció. Si todavía no lo activaste en este dispositivo, entra con tu contraseña y actívalo en tu cuenta."
    : "No se activó. Inténtalo otra vez y mira a la cámara o pon tu huella.";
  return entering ? "No se pudo entrar con reconocimiento facial. Entra con tu contraseña." : "No se pudo activar. Inténtalo otra vez.";
}
