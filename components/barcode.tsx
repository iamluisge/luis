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
