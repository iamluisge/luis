"use client";

import { useEffect, useRef } from "react";
import { filmImage, filmOf, type FilmImage, type FilmName } from "@/lib/winky-films";
import { mouthLevel } from "@/lib/winky-lips";

/** Pinta los cuadros de la película uno a uno. Si Winky está sonando, escoge entre los cercanos el que tenga la boca como va la voz. "speak": la película que usa mientras habla. */
export default function WinkyFilm({ play, speak, talking = false }: { play: FilmName; speak?: FilmName; talking?: boolean }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const talkingRef = useRef(talking);
  useEffect(() => { talkingRef.current = talking; }, [talking]);

  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen) return;
    let active = true;
    // Fuera de la pantalla no se pinta: era trabajo para nada.
    let inSight = true;
    const watcher = new IntersectionObserver((entries) => { inSight = entries.at(-1)!.isIntersecting; });
    watcher.observe(canvas);
    let frame = 0;
    let last = 0;
    let at = 0;
    /** Por dónde va la película; "at" es el cuadro que se pinta. */
    let beat = 0;
    let way = 1;
    let showing = play;
    const ready: Partial<Record<FilmName, FilmImage>> = {};
    const draw = () => {
      const image = ready[showing];
      if (!image) return;
      const { width, height } = filmOf(showing);
      if (canvas.width !== width || canvas.height !== height) Object.assign(canvas, { width, height });
      else pen.clearRect(0, 0, width, height);
      pen.drawImage(image, at % 8 * width, Math.floor(at / 8) * height, width, height, 0, 0, width, height);
    };
    /** Entre varios cuadros, el de la boca más parecida; "cost" evita saltos que se noten en el cuerpo. */
    const closest = (choices: number[], level: number, cost: (choice: number) => number) => {
      const { mouth = "" } = filmOf(showing);
      const off = (choice: number) => Math.abs(Number(mouth[choice]) / 9 - level) + cost(choice);
      return choices.reduce((best, choice) => off(choice) < off(best) ? choice : best);
    };
    const next = () => {
      const { count, from, mouth, blinks = [] } = filmOf(showing);
      const level = mouthLevel();
      if (showing === speak) {
        // La película sigue avanzando aunque la voz pida siempre la misma boca: así mueve la cabeza y no se queda frisada.
        if (beat + way >= count || beat + way < 0) way = -way;
        beat += way;
        // El parpadeo pasa completo y de corrido.
        if (blinks.includes(beat)) { at = beat; return; }
        const near = Array.from({ length: 13 }, (_, index) => beat - 6 + index).filter((index) => index >= 0 && index < count && !blinks.includes(index));
        // Mientras la voz se mide, la mueve a su aire.
        at = closest(near, level ?? .5 + .5 * Math.sin(last / 90), (choice) => choice === at ? .1 : Math.abs(choice - at) * .03);
        return;
      }
      if (from === undefined) { at = (at + 1) % count; return; }
      if (beat + way >= count || (way < 0 && beat + way < from)) way = -way;
      beat += way;
      // La película avanza siempre; la boca se busca cerca de donde va, sin brincos y sin volver atrás si se puede.
      const near = Array.from({ length: 9 }, (_, index) => beat - 4 + index).filter((index) => index >= 0 && index < count && Math.abs(index - at) <= 6);
      at = mouth && level !== null && near.length > 0 ? closest(near, level, (choice) => { const step = (choice - at) * way; return step < 0 ? step * -.06 : Math.abs(step - 1) * .04; }) : beat;
    };
    const tick = (now: number) => {
      frame = requestAnimationFrame(tick);
      if (!inSight) return;
      const { ms, count } = filmOf(showing);
      if (now - last < ms / count - 6) return;
      last = now;
      const wanted = speak && talkingRef.current && ready[speak] ? speak : play;
      if (wanted !== showing) { showing = wanted; at = beat = 0; way = 1; } else next();
      draw();
    };
    const still = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    for (const name of new Set([play, ...(speak && !still ? [speak] : [])])) {
      filmImage(name).then((image) => {
        if (!active) return;
        ready[name] = image;
        if (name !== play) return;
        draw();
        if (!still) frame = requestAnimationFrame(tick);
      }).catch((error: unknown) => console.warn("No se pudo preparar el dibujo de Winky.", error));
    }
    return () => { active = false; watcher.disconnect(); cancelAnimationFrame(frame); };
  }, [play, speak]);

  return <canvas ref={ref} className="winky-film" width={filmOf(play).width} height={filmOf(play).height} />;
}
