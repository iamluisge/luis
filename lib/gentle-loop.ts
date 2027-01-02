/** Cada segundo si la base de datos contesta rápido. Si tarda, se le da respiro: preguntarle más seguido la pone peor. */
export const restAfter = (tookMs: number) => Math.min(60_000, Math.max(1_000, tookMs * 10));

/** Repite "look" sin amontonar preguntas: la siguiente espera a que termine la anterior. "look" dice si salió bien. */
export function gentleLoop(look: () => Promise<boolean>) {
  let timer: number | undefined;
  let busy = false;
  let active = true;
  let failures = 0;
  const turn = async () => {
    window.clearTimeout(timer);
    // Con la página en otra pestaña no se gasta nada: al volver se pregunta enseguida.
    if (busy || !active || document.hidden) return;
    busy = true;
    const start = Date.now();
    failures = await look() ? 0 : failures + 1;
    busy = false;
    window.clearTimeout(timer);
    if (active) timer = window.setTimeout(() => void turn(), failures > 0 ? Math.min(60_000, 5_000 * 2 ** failures) : restAfter(Date.now() - start));
  };
  const returned = () => void turn();
  void turn();
  document.addEventListener("visibilitychange", returned);
  return () => {
    active = false;
    window.clearTimeout(timer);
    document.removeEventListener("visibilitychange", returned);
  };
}
