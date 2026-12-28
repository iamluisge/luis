const letters = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ $%*+-./:";

/** Un código QR de 29 × 29 con hasta 61 letras mayúsculas, números y signos de dirección web. Se lee aunque se dañe un 15 %. */
export function textQr(text: string): boolean[][] | null {
  if (text.length > 61 || [...text].some((letter) => !letters.includes(letter))) return null;
  const size = 29;

  // Los datos: modo de letras, cuántas son y las letras de dos en dos.
  let bits = `0010${text.length.toString(2).padStart(9, "0")}`;
  for (const pair of text.match(/..?/g) ?? []) {
    const value = [...pair].reduce((total, letter) => total * 45 + letters.indexOf(letter), 0);
    bits += value.toString(2).padStart(pair.length === 2 ? 11 : 6, "0");
  }
  bits += "0000".slice(0, 352 - bits.length);
  bits = bits.padEnd(Math.ceil(bits.length / 8) * 8, "0");
  const data = bits.match(/.{8}/g)!.map((byte) => parseInt(byte, 2));
  for (let pad = 0; data.length < 44; pad++) data.push(pad % 2 ? 0x11 : 0xec);

  // La corrección (Reed-Solomon, 26 bytes).
  const multiply = (first: number, second: number) => {
    let result = 0;
    for (let bit = 7; bit >= 0; bit--) result = (result << 1) ^ ((result >>> 7) * 0x11d) ^ (((second >>> bit) & 1) * first);
    return result;
  };
  const divisor: number[] = [...Array<number>(25).fill(0), 1];
  for (let step = 0, root = 1; step < 26; step++, root = multiply(root, 2)) {
    for (let at = 0; at < 26; at++) divisor[at] = multiply(divisor[at], root) ^ (divisor[at + 1] ?? 0);
  }
  const correction = Array<number>(26).fill(0);
  for (const byte of data) {
    const factor = byte ^ correction.shift()!;
    correction.push(0);
    divisor.forEach((value, at) => { correction[at] ^= multiply(value, factor); });
  }
  const stream = [...data, ...correction].map((byte) => byte.toString(2).padStart(8, "0")).join("");

  // null es lo que todavía queda libre para los datos.
  const modules = Array.from({ length: size }, () => Array<boolean | null>(size).fill(null));
  const finder = (row: number, column: number) => {
    for (let y = -1; y <= 7; y++) for (let x = -1; x <= 7; x++) {
      if (row + y < 0 || row + y >= size || column + x < 0 || column + x >= size) continue;
      const ring = Math.max(Math.abs(y - 3), Math.abs(x - 3));
      modules[row + y][column + x] = ring !== 2 && ring !== 4;
    }
  };
  finder(0, 0);
  finder(0, size - 7);
  finder(size - 7, 0);
  for (let y = -2; y <= 2; y++) for (let x = -2; x <= 2; x++) modules[22 + y][22 + x] = Math.max(Math.abs(y), Math.abs(x)) !== 1;
  for (let at = 8; at < size - 8; at++) modules[6][at] = modules[at][6] = at % 2 === 0;

  // Formato: corrección media (0) y máscara 0.
  let rest = 0;
  for (let step = 0; step < 10; step++) rest = (rest << 1) ^ ((rest >>> 9) * 0x537);
  const format = rest ^ 0x5412;
  const bit = (at: number) => ((format >>> at) & 1) === 1;
  for (let at = 0; at <= 5; at++) modules[at][8] = bit(at);
  modules[7][8] = bit(6);
  modules[8][8] = bit(7);
  modules[8][7] = bit(8);
  for (let at = 9; at < 15; at++) modules[8][14 - at] = bit(at);
  for (let at = 0; at < 8; at++) modules[8][size - 1 - at] = bit(at);
  for (let at = 8; at < 15; at++) modules[size - 15 + at][8] = bit(at);
  modules[size - 8][8] = true;

  // Los datos suben y bajan de dos en dos columnas, desde la derecha.
  let next = 0;
  for (let right = size - 1; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    for (let step = 0; step < size; step++) {
      for (const column of [right, right - 1]) {
        const row = ((right + 1) & 2) === 0 ? size - 1 - step : step;
        if (modules[row][column] !== null) continue;
        modules[row][column] = (stream[next++] === "1") !== ((row + column) % 2 === 0);
      }
    }
  }
  return modules as boolean[][];
}
