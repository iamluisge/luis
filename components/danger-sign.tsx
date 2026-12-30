const outer = "M120 26 216 192H24Z";
const face = "M120 72 179 174H61Z";

/** La señal de peligro del código cancelado: marco amarillo de metal con franjas que corren, cristal negro y el signo encendido. El resplandor sale por fuera. */
export default function DangerSign() {
  return (
    <svg className="danger-sign" viewBox="0 0 240 216" aria-hidden="true">
      <defs>
        <linearGradient id="danger-gold" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stopColor="#fffbd1" /><stop offset=".3" stopColor="#ffd60a" /><stop offset=".65" stopColor="#ff9d00" /><stop offset="1" stopColor="#ffe45c" /></linearGradient>
        <linearGradient id="danger-lit" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#fffde0" /><stop offset=".5" stopColor="#ffe01a" /><stop offset="1" stopColor="#ffab00" /></linearGradient>
        <radialGradient id="danger-glass" cx=".5" cy=".7" r=".75"><stop offset="0" stopColor="#4a2b00" /><stop offset=".55" stopColor="#150c04" /><stop offset="1" stopColor="#040303" /></radialGradient>
        <linearGradient id="danger-shine" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stopColor="#ffd60a" stopOpacity="0" /><stop offset="1" stopColor="#ffe45c" stopOpacity=".6" /></linearGradient>
        <pattern id="danger-stripes" width="24" height="24" patternUnits="userSpaceOnUse" patternTransform="skewX(-40)"><path d="M0 0h12v24H0Z" fill="#0b0906" /></pattern>
        <mask id="danger-band"><path d={outer} fill="#fff" stroke="#fff" strokeWidth="14" strokeLinejoin="round" /><path d={face} fill="#000" stroke="#000" strokeWidth="14" strokeLinejoin="round" /></mask>
        <clipPath id="danger-half"><path d="M120 0h120v216H120Z" /></clipPath>
        <clipPath id="danger-window"><path d={face} /></clipPath>
      </defs>
      {/* Ondas y rayos que salen hacia fuera. */}
      <g className="danger-waves"><path d={outer} /><path d={outer} /><path d={outer} /></g>
      <g className="danger-rays"><path d="M120 6V-22M52 88 26 73M188 88l26-15M12 202l-24 14M228 202l24 14M120 210v24M86 30 72 8M154 30l14-22M24 146l-28-10M216 146l28-10" /></g>
      {/* El marco: canto oscuro, metal y franjas que corren. */}
      <path d={outer} fill="#5c2c00" stroke="#5c2c00" strokeWidth="22" strokeLinejoin="round" transform="translate(0 6)" />
      <path d={outer} fill="url(#danger-gold)" stroke="url(#danger-gold)" strokeWidth="22" strokeLinejoin="round" />
      <g mask="url(#danger-band)">
        {[undefined, "matrix(-1 0 0 1 240 0)"].map((mirror) => <g key={mirror ?? "derecha"} transform={mirror}><g clipPath="url(#danger-half)"><rect className="danger-stripes" x="60" y="0" width="240" height="216" fill="url(#danger-stripes)" /></g></g>)}
      </g>
      {/* El cristal, con una luz que lo recorre. */}
      <path d={face} fill="url(#danger-glass)" stroke="#ffd60a" strokeWidth="5" strokeLinejoin="round" />
      <g clipPath="url(#danger-window)"><rect className="danger-scan" x="50" y="34" width="140" height="40" fill="url(#danger-shine)" /></g>
      {/* La luz que le da la vuelta al marco. */}
      <path className="danger-runner" d="M120 15 226 198H14Z" pathLength="100" />
      <g className="danger-mark"><path d="M108 97h24l-6 40h-12ZM111 146h18v15h-18Z" /></g>
    </svg>
  );
}
