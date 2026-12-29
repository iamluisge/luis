import WinkyFilm from "@/components/winky-film";
import type { Arrival } from "@/lib/winky-arrivals";
import { hasFilm } from "@/lib/winky-films";

/** El dibujo con que llega Winky. Unas llegan con movimiento de verdad (lib/winky-films). De las demás, cada tira trae cuatro poses: va recortada en su marco para que nunca se vea más de una a la vez, y solo se desliza, sin volver a pintarse, que en algunos teléfonos dejaba rastros. */
export default function WinkyRunner({ arrival }: { arrival: Arrival }) {
  return (
    <>
    {arrival === "margaret" && <i className="winky-watcher" aria-hidden="true"><span className="winky-frame"><b /></span></i>}
    <i className={`winky-runner is-${arrival}`} aria-hidden="true">
      <span className="winky-frame">{hasFilm(arrival) ? <WinkyFilm play={arrival} /> : <b />}</span>
      {arrival === "gallo" && <span className="winky-frame winky-rooster"><b /></span>}
      {arrival === "chancla" && <span className="winky-slipper" />}
    </i>
    </>
  );
}
