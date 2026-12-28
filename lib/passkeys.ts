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
