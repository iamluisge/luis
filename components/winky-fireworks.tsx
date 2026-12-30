"use client";

import { useEffect, useRef, type CSSProperties } from "react";
import { Confetti } from "@/components/confetti";
import { arrivalMs } from "@/lib/winky-arrivals";

/** Un fuego artificial suelto: dos anillos de chispas que se abren y caen. */
export function Firework({ x, y, delay = 0, hue }: { x: number | string; y: number | string; delay?: number; hue: number }) {
  return <i className="firework" style={{ left: typeof x === "number" ? `${x}%` : x, top: typeof y === "number" ? `${y}%` : y, "--at": `${delay}s`, "--hue": hue } as CSSProperties}><b /><b /></i>;
}

const pops = [650];
/** El confeti de la celebración: revienta una sola vez donde está Winky y cae mientras ella celebra. Al salir el cuadro no sale más; el que va por el aire termina de caer. */
export const PartyConfetti = () => <Confetti pops={pops} pourMs={arrivalMs("fiesta")} />;

const hues = [350, 45, 200, 275, 130, 25, 320];
/** Cuánto tiempo siguen saliendo cohetes. */
const showMs = 7000;

/** Los cohetes suben desde abajo y revientan por todo el cielo, detrás de Winky. */
export default function WinkyFireworks() {
  const ref = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const canvas = ref.current;
    const pen = canvas?.getContext("2d");
    if (!canvas || !pen || window.matchMedia("(prefers-reduced-motion: reduce)").matches) return;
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
    type Rocket = { x: number; from: number; top: number; age: number; hue: number };
    type Spark = { x: number; y: number; dx: number; dy: number; age: number; life: number; hue: number; size: number };
    let rockets: Rocket[] = [];
    let sparks: Spark[] = [];
    const rise = .55;
    let launched = 0;
    const launch = () => {
      // Uno a cada lado por turno, y cada tanto uno por el centro, para que llenen el cielo sin taparla.
      const place = [.2, .8, .5, .1, .9][launched % 5] + (Math.random() - .5) * .14;
      rockets.push({ x: place * width, from: height, top: height * (.1 + Math.random() * (launched % 5 === 2 ? .12 : .4)), age: 0, hue: hues[launched % hues.length] });
      launched += 1;
    };
    const burst = ({ x, top, hue }: Rocket) => {
      const reach = Math.min(420, Math.max(230, width * .34));
      const add = (count: number, force: number, tone: number, spread: number) => {
        for (let index = 0; index < count; index += 1) {
          const angle = index / count * Math.PI * 2 + Math.random() * .12;
          const speed = force * (1 - Math.random() * spread);
          sparks.push({ x, y: top, dx: Math.cos(angle) * speed, dy: Math.sin(angle) * speed, age: 0, life: 1.1 + Math.random() * .7, hue: tone, size: 2 + Math.random() * 1.8 });
        }
      };
      add(46, reach, hue, .12);
      add(30, reach * .6, hue + 45, .35);
    };
    const started = performance.now();
    let last = started;
    let next = 0;
    let frame = 0;
    const draw = (now: number) => {
      const step = Math.min(.05, (now - last) / 1000);
      last = now;
      const running = now - started;
      if (running >= next && running < showMs) { launch(); next = running + 260 + Math.random() * 240; }
      pen.setTransform(scale, 0, 0, scale, 0, 0);
      pen.clearRect(0, 0, width, height);
      pen.globalCompositeOperation = "lighter";
      pen.lineCap = "round";
      for (const one of rockets) {
        one.age += step;
        const y = (share: number) => one.from + (one.top - one.from) * (1 - (1 - Math.min(1, Math.max(0, share))) ** 2);
        const tail = pen.createLinearGradient(0, y(one.age / rise), 0, y(one.age / rise - .22) + 1);
        tail.addColorStop(0, "#fff6d8");
        tail.addColorStop(1, `hsl(${one.hue} 100% 60% / 0)`);
        pen.strokeStyle = tail;
        pen.lineWidth = 3.5;
        pen.beginPath();
        pen.moveTo(one.x, y(one.age / rise));
        pen.lineTo(one.x, y(one.age / rise - .22));
        pen.stroke();
        if (one.age >= rise) burst(one);
      }
      rockets = rockets.filter((one) => one.age < rise);
      for (const one of sparks) {
        one.age += step;
        one.dx *= 1 - 1.9 * step;
        one.dy = one.dy * (1 - 1.9 * step) + 95 * step;
        one.x += one.dx * step;
        one.y += one.dy * step;
        const left = Math.max(0, 1 - one.age / one.life);
        // Al apagarse titilan.
        const glow = left < .45 ? left * 2 * (.55 + Math.random() * .45) : 1;
        pen.strokeStyle = `hsl(${one.hue} 100% ${one.age < .12 ? 88 : 66}% / ${glow})`;
        pen.lineWidth = one.size;
        pen.beginPath();
        pen.moveTo(one.x, one.y);
        pen.lineTo(one.x - one.dx * .09, one.y - one.dy * .09);
        pen.stroke();
      }
      sparks = sparks.filter((one) => one.age < one.life);
      pen.globalCompositeOperation = "source-over";
      if (running < showMs || rockets.length > 0 || sparks.length > 0) frame = requestAnimationFrame(draw);
    };
    frame = requestAnimationFrame(draw);
    return () => { cancelAnimationFrame(frame); window.removeEventListener("resize", fit); };
  }, []);
  return <canvas ref={ref} className="winky-fireworks" aria-hidden="true" />;
}
