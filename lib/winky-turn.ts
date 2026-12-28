/** Quién tiene el turno: mientras la bienvenida se decide, espera la voz o está hablando, Winky no sale de ninguna otra forma. */
const greeting = new Set<"deciding" | "shown">();
export const greetingTurn = (reason: "deciding" | "shown", busy: boolean) => { if (busy) greeting.add(reason); else greeting.delete(reason); };
export const wait = (ms: number) => new Promise<void>((next) => window.setTimeout(next, ms));

/** Espera a que la bienvenida termine del todo, y deja un respiro antes de que salga lo siguiente. */
export async function afterGreeting(active: () => boolean) {
  await wait(400);
  if (greeting.size === 0) return;
  while (active() && greeting.size > 0) await wait(250);
  await wait(900);
}
