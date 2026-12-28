import { textQr } from "@/lib/qr";

const left = ["0001101", "0011001", "0010011", "0111101", "0100011", "0110001", "0101111", "0111011", "0110111", "0001011"];
const parity = ["LLLLLL", "LLGLGG", "LLGGLG", "LLGGGL", "LGLLGG", "LGGLLG", "LGGGLL", "LGLGLG", "LGLGGL", "LGGLGL"];
const flip = (bits: string) => bits.replace(/./g, (bit) => bit === "0" ? "1" : "0");
const mirror = (bits: string) => [...bits].reverse().join("");

// Barras de un código EAN-13 (o UPC de 12 dígitos). null: no es de ese tipo.
export function barcodeBars(code: string) {
  const digits = /^\d{12}$/.test(code) ? `0${code}` : code;
  if (!/^\d{13}$/.test(digits)) return null;
  const numbers = [...digits].map(Number);
  const sum = numbers.reduce((total, digit, index) => total + digit * (index % 2 ? 3 : 1), 0);
  if (sum % 10 !== 0) return null;
  const first = numbers.slice(1, 7).map((digit, index) => parity[numbers[0]][index] === "L" ? left[digit] : mirror(flip(left[digit]))).join("");
  const second = numbers.slice(7).map((digit) => flip(left[digit])).join("");
  return `101${first}01010${second}101`;
}

export default function Barcode({ code }: { code: string }) {
  const bars = barcodeBars(code);
  if (!bars) return <strong>{code}</strong>;
  return (
    <svg className="barcode" viewBox="0 0 113 50" role="img" aria-label={`Código de barra ${code}`} shapeRendering="crispEdges">
      <rect width="113" height="50" fill="#fff" />
      {[...bars.matchAll(/1+/g)].map((bar) => <rect key={bar.index} x={9 + bar.index} width={bar[0].length} height="40" fill="#000" />)}
      <text x="56.5" y="49" textAnchor="middle" fontSize="9" fontFamily="monospace">{code}</text>
    </svg>
  );
}

const eyes = [[4, 4], [26, 4], [4, 26]];
/** Lo abre la cámara de cualquier teléfono, de lejos y torcido. Puntos redondos; cada uno ocupa 9 puntos de la impresora. */
export function QrCode({ text }: { text: string }) {
  const modules = textQr(text);
  if (!modules) return null;
  return (
    <svg className="qr-code" viewBox="0 0 37 37" role="img" aria-label="Código QR">
      <rect width="37" height="37" fill="#fff" />
      {modules.flatMap((row, y) => row.map((dark, x) => dark && !eyes.some(([left, top]) => x + 4 >= left && x + 4 < left + 7 && y + 4 >= top && y + 4 < top + 7) && <rect key={`${x}-${y}`} x={x + 4} y={y + 4} width="1" height="1" rx=".28" fill="#000" />))}
      {eyes.map(([x, y]) => <g key={`${x}-${y}`}><rect x={x + .5} y={y + .5} width="6" height="6" rx="1.8" fill="none" stroke="#000" strokeWidth="1" /><rect x={x + 2} y={y + 2} width="3" height="3" rx=".9" fill="#000" /></g>)}
    </svg>
  );
}

// Anchos de barra y espacio de cada símbolo de Code 128, del 0 al 105. El de cierre es aparte.
const widths = "212222 222122 222221 121223 121322 131222 122213 122312 132212 221213 221312 231212 112232 122132 122231 113222 123122 123221 223211 221132 221231 213212 223112 312131 311222 321122 321221 312212 322112 322211 212123 212321 232121 111323 131123 131321 112313 132113 132311 211313 231113 231311 112133 112331 132131 113123 113321 133121 313121 211331 231131 213113 213311 213131 311123 311321 331121 312113 312311 332111 314111 221411 431111 111224 111422 121124 121421 141122 141221 112214 112412 122114 122411 142112 142211 241211 221114 413111 241112 134111 111242 121142 121241 114212 124112 124211 411212 421112 421211 212141 214121 412121 111143 111341 131141 114113 114311 411113 411311 113141 114131 311141 411131 211412 211214 211232".split(" ");

/** Un número de cualquier largo en barras (Code 128), sin escribirlo debajo. Lo leen la cámara y los lectores de mano. */
export function NumberBarcode({ code, label }: { code: string; label: string }) {
  const symbols = code.length % 2 === 0 ? [105, ...(code.match(/../g) ?? []).map(Number)] : [104, ...[...code].map((digit) => Number(digit) + 16)];
  const check = symbols.reduce((total, symbol, index) => total + symbol * Math.max(1, index), 0) % 103;
  const stripes = [...[...symbols, check].map((symbol) => widths[symbol]), "2331112"].join("");
  let at = 10;
  const bars = [...stripes].map((digit, index) => {
    const bar = { x: at, width: Number(digit), dark: index % 2 === 0 };
    at += bar.width;
    return bar;
  });
  return (
    <svg className="barcode" viewBox={`0 0 ${at + 10} 40`} preserveAspectRatio="none" role="img" aria-label={label} shapeRendering="crispEdges">
      <rect width={at + 10} height="40" fill="#fff" />
      {bars.filter(({ dark }) => dark).map(({ x, width }) => <rect key={x} x={x} width={width} height="40" fill="#000" />)}
    </svg>
  );
}

const quiet = 10;
/**
 * El código de un artículo en Code 128, de dos en dos dígitos: con los mismos números ocupa un ancho intermedio que
 * EAN-13 no da en una impresora de 203 puntos, y cada barra cae en puntos completos.
 */
export function ProductBarcode({ code, dotsMm = 0.2502 }: { code: string; /** Lo que mide la barra más fina: 2 puntos. */ dotsMm?: number }) {
  const pairs = (code.match(/../g) ?? []).map(Number);
  // El dígito que sobra va solo, después de cambiar de juego (100).
  const symbols = [105, ...pairs, ...(code.length % 2 ? [100, Number(code.at(-1)) + 16] : [])];
  const check = symbols.reduce((total, symbol, index) => total + symbol * Math.max(1, index), 0) % 103;
  let at = quiet;
  const bars = [...[...symbols, check].map((symbol) => widths[symbol]), "2331112"].join("").split("").map((digit, index) => {
    const bar = { x: at, width: Number(digit), dark: index % 2 === 0 };
    at += bar.width;
    return bar;
  });
  const total = at + quiet;
  return (
    <svg className="barcode" style={{ width: `${total * dotsMm}mm` }} viewBox={`0 0 ${total} 46`} role="img" aria-label={`Código de barra ${code}`} shapeRendering="crispEdges">
      {bars.filter(({ dark }) => dark).map(({ x, width }) => <rect key={x} x={x} width={width} height="35" fill="#000" />)}
      <text x={total / 2} y="45" textAnchor="middle" fontSize="10" fontFamily="monospace">{code}</text>
    </svg>
  );
}
