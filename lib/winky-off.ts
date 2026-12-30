import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { saveOff } from "@/lib/winky-arrivals";

const freshMs = 2 * 60_000;
let askedAt = 0;
let asking: Promise<void> = Promise.resolve();

/** Pregunta qué animaciones desactivó el dueño. Si falla, vale lo último que se supo. */
export function refreshOff() {
  if (Date.now() - askedAt < freshMs) return asking;
  askedAt = Date.now();
  asking = (async () => {
    const answer = await getSupabaseBrowserClient()?.rpc("winky_off");
    if (answer?.error) console.warn("No se pudo saber qué animaciones de Winky están desactivadas.", answer.error);
    else if (answer) saveOff(answer.data as string[]);
  })().catch((error: unknown) => console.warn("No se pudo saber qué animaciones de Winky están desactivadas.", error));
  return asking;
}
