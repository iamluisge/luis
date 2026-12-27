const pause = (milliseconds: number) => new Promise<void>((next) => window.setTimeout(next, milliseconds));
const waits = [1500, 4000, 8000, 15000];

/** Lo que se le dice a la persona cuando no hubo respuesta: no siempre es su internet. */
export class NoAnswerError extends Error {
  constructor() {
    super(navigator.onLine
      ? "La página no está respondiendo en este momento, aunque tu internet funciona. Espera un minuto e inténtalo otra vez."
      : "Tu equipo se quedó sin internet. Revisa la conexión e inténtalo otra vez.");
    this.name = "NoAnswerError";
  }
}

/**
 * Como fetch, pero si nadie contesta espera y vuelve a probar, durante medio minuto.
 * `alreadyDone` se consulta antes de repetir algo que no debe hacerse dos veces: si ya se hizo, devuelve null.
 */
export async function fetchRetry(url: string, options: RequestInit, alreadyDone?: () => Promise<boolean>): Promise<Response | null> {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await fetch(url, options);
    } catch (error) {
      if (options.signal?.aborted) throw error;
      console.warn(`Sin respuesta de ${url} (intento ${attempt + 1}).`, error);
    }
    if (attempt < waits.length) await pause(waits[attempt]);
    if (options.signal?.aborted) throw new DOMException("Cancelado.", "AbortError");
    if (alreadyDone && await alreadyDone()) return null;
    if (attempt >= waits.length) throw new NoAnswerError();
  }
}
