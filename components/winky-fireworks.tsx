import type { CSSProperties } from "react";

/** Dónde y cuándo revienta cada uno, de los que salen con la celebración. */
const show = [[18, 26, .45, 350], [80, 20, 1.15, 200], [50, 12, 2.3, 45], [14, 62, 3.1, 275], [86, 58, 3.75, 130], [62, 30, 4.35, 0]];

/** Un fuego artificial: dos anillos de chispas que se abren y caen. */
export function Firework({ x, y, delay = 0, hue }: { x: number | string; y: number | string; delay?: number; hue: number }) {
  return <i className="firework" style={{ left: typeof x === "number" ? `${x}%` : x, top: typeof y === "number" ? `${y}%` : y, "--at": `${delay}s`, "--hue": hue } as CSSProperties}><b /><b /></i>;
}

export default function WinkyFireworks() {
  return <span className="winky-fireworks" aria-hidden="true">{show.map(([x, y, delay, hue]) => <Firework key={delay} x={x} y={y} delay={delay} hue={hue} />)}</span>;
}
