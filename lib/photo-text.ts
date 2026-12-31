/** Los renglones que ocupa un texto. Se cuenta con holgura: si sobra, solo queda aire. */
export function rowsOf(text: string, perRow: number) {
  let rows = 1, used = 0;
  for (const word of text.split(" ")) {
    if (used && used + 1 + word.length > perRow) { rows += 1; used = 0; }
    used += (used ? 1 : 0) + word.length;
  }
  return rows;
}
/** La letra no trae los espacios finos que ponen los formatos. */
export const plain = (text: string) => text.replace(/[\u00a0\u202f]/g, " ");
