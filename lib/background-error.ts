/** La consulta ni siquiera llegó: se cortó el internet o la computadora acaba de despertar. */
export function isOffline(error: unknown) {
  const message = typeof error === "object" && error !== null && "message" in error ? String(error.message) : String(error);
  return /failed to fetch|networkerror|load failed|network connection|fetch failed/i.test(message);
}

/** Para lo que se actualiza solo cada cierto tiempo. Sin conexión no es una falla: se intenta otra vez en la próxima vuelta. */
export function reportBackground(what: string, error: unknown) {
  if (isOffline(error)) return console.warn(`${what} Sin conexión: se intenta otra vez en un momento.`);
  const { message, code } = (typeof error === "object" && error !== null ? error : { message: error }) as { message?: unknown; code?: unknown };
  console.error([what, message, code && `(${code})`].filter(Boolean).join(" "));
}
