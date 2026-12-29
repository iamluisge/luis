import type { Arrival } from "@/lib/winky-arrivals";

/** El dibujo con que llega Winky. Cada tira trae cuatro poses: va recortada en su marco para que nunca se vea más de una a la vez, y solo se desliza, sin volver a pintarse, que en algunos teléfonos dejaba rastros. */
export default function WinkyRunner({ arrival }: { arrival: Arrival }) {
  return (
    <i className={`winky-runner is-${arrival}`} aria-hidden="true">
      <span className="winky-frame"><b /></span>
      {arrival === "gallo" && <span className="winky-frame winky-rooster"><b /></span>}
      {arrival === "chancla" && <span className="winky-slipper" />}
    </i>
  );
}
