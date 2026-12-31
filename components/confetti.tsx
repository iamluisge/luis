"use client";

import { useEffect, useRef } from "react";

const colors = ["#ffd24a", "#fff3c4", "#e5122d", "#22c7e8", "#b06bff", "#3ddc84", "#ff7ac6"];
/** Cuándo hala Winky el lanzador en su película de Año Nuevo. */
const yearPops = [900, 2400];

/** Revienta donde está Winky en cada "pops" y cae desde arriba por la pantalla completa, por encima de todo y sin estorbar a los botones. "pourMs": cuánto tiempo sigue saliendo; lo que ya va cayendo termina de caer. */
export function Confetti({ pops, pourMs }: { pops: number[]; pourMs: number }) {
  const ref = useRef<HTMLCanvasElement>(null);
  const timing = useRef({ pops, pourMs });
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
    const { pops, pourMs } = timing.current;
    const scale = Math.min(2, window.devicePixelRatio || 1);
    let width = 0;
    let height = 0;
    const fit = () => {
      width = window.innerWidth;
      height = window.innerHeight;
      canvas.width = width * scale;
      canvas.height = height * scale;
    };
    fit();
    window.addEventListener("resize", fit);
    type Piece = { x: number; y: number; dx: number; dy: number; size: number; color: string; turn: number; spin: number; sway: number; round: boolean };
    const piece = (x: number, y: number, dx: number, dy: number): Piece => ({ x, y, dx, dy, size: 6 + Math.random() * 8, color: colors[Math.floor(Math.random() * colors.length)], turn: Math.random() * 7, spin: (Math.random() - .5) * 9, sway: Math.random() * 7, round: Math.random() < .2 });
    let pieces: Piece[] = [];
    /** La boca del lanzador, o la misma Winky, donde esté en ese momento. */
    const burst = () => {
      const winky = document.querySelector(".winky-stage .winky-runner")?.getBoundingClientRect();
      const x = winky ? winky.left + winky.width * .33 : width / 2;
      const y = winky ? winky.top + winky.height * .5 : height / 2;
      for (let index = 0; index < 170; index += 1) {
        const angle = -Math.PI / 2 + (Math.random() - .5) * 2.2;
        const force = (.35 + Math.random() * .95) * Math.max(width, height);
        pieces.push(piece(x, y, Math.cos(angle) * force, Math.sin(angle) * force));
      }
    };
    const perSecond = Math.min(130, Math.max(50, window.innerWidth / 9));
    const started = performance.now();
    let last = started;
    let owed = 0;
    let bursts = 0;
    let frame = 0;
    const draw = (now: number) => {
      const step = Math.min(.05, (now - last) / 1000);
      last = now;
      const running = now - started;
      if (bursts < pops.length && running > pops[bursts]) { bursts += 1; burst(); }
      if (running > pops[0] + 250 && running < pourMs) for (owed += perSecond * step; owed >= 1; owed -= 1) pieces.push(piece(Math.random() * width, -20, 0, 90 + Math.random() * 120));
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.clearRect(0, 0, width, height);
      for (const one of pieces) {
        one.dx *= 1 - 1.1 * step;
        one.dy += (170 - one.dy) * 1.3 * step;
        one.sway += step * 3;
        one.x += (one.dx + Math.sin(one.sway) * 45) * step;
        one.y += one.dy * step;
        one.turn += one.spin * step;
        pen.save();
        pen.translate(one.x, one.y);
        pen.rotate(one.turn);
        pen.scale(1, Math.cos(one.sway * 1.7));
        pen.fillStyle = one.color;
        if (one.round) { pen.beginPath(); pen.arc(0, 0, one.size / 2, 0, 7); pen.fill(); } else pen.fillRect(-one.size / 2, -one.size / 3, one.size, one.size * .66);
        pen.restore();
      }
      pieces = pieces.filter((one) => one.y < height + 30);
      if (running < pourMs || pieces.length > 0) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", fit); };
  }, []);
  return <canvas ref={ref} className="confetti" aria-hidden="true" />;
}

/** Lo que acompaña a Winky al felicitar el Año Nuevo: el 2027 dorado y el confeti. */
export default function YearParty() {
  return <><strong className="new-year-sign" aria-hidden="true">2027</strong><Confetti pops={yearPops} pourMs={14_000} /></>;
}
