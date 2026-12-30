import { filmImage } from "@/lib/winky-films";

/** Quién tiene el turno: mientras la bienvenida se decide, espera la voz o está hablando, Winky no sale de ninguna otra forma. */
const greeting = new Set<"deciding" | "shown">();
export const greetingTurn = (reason: "deciding" | "shown", busy: boolean) => { if (busy) greeting.add(reason); else greeting.delete(reason); };
export const wait = (ms: number) => new Promise<void>((next) => window.setTimeout(next, ms));

/** Espera a que esta pestaña esté a la vista: si no, Winky se oiría sin verse mientras la persona mira otra. */
export function whenVisible() {
  if (document.visibilityState === "visible") return Promise.resolve();
  return new Promise<void>((next) => {
    const look = () => {
      if (document.visibilityState !== "visible") return;
      document.removeEventListener("visibilitychange", look);
      next();
    };
    document.addEventListener("visibilitychange", look);
  });
}

/** El dibujo de Winky pesa: se espera a que esté listo para que no se oiga antes de verse. */
export function drawingReady() {
  // El de hablar se va bajando a la vez, sin esperarlo.
  filmImage("habla").catch(() => {});
  return Promise.race([filmImage("reposo").catch((error: unknown) => console.warn("No se pudo preparar el dibujo de Winky.", error)), wait(6000)]);
}

/** Espera a que la bienvenida termine del todo, y deja un respiro antes de que salga lo siguiente. "soon": si no hay bienvenida, sale ya. "patience": cuánto espera como máximo, por si la bienvenida se quedó esperando un toque. */
export async function afterGreeting(active: () => boolean, soon = false, patience = Infinity) {
  const until = Date.now() + patience;
  if (!soon) await wait(400);
  if (greeting.size === 0) return;
  while (active() && greeting.size > 0 && Date.now() < until) await wait(250);
  await wait(900);
}
