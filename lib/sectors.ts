import { zones } from "@/lib/dominican-republic";
import { sectorNames, zoneCodes } from "@/lib/sector-names";

/** Solo en el servidor. Entiende la provincia, el municipio y el sector aunque lleguen mal escritos: «el lo marranito» es Los Marranitos. */

const plain = (text: string) => text.toLowerCase().normalize("NFD").replace(/\p{M}/gu, "").replace(/[^\p{L}\p{N}]+/gu, " ").trim();
/** Lo que se escribe o se deja sin que cambie el lugar. */
const filler = new Set("a al barrio calle d de del e el en ens ensanche es la las lo los mi residencial res sector urb urbanizacion vivo y yo katye nan".split(" "));
const wordsOf = (text: string) => plain(text).split(" ").filter((word) => word && !filler.has(word));
/** Como suena: b y v, s y z, c y qu, la h, y la s final que casi no se dice. */
const sound = (word: string) => word.replace(/h/g, "").replace(/v/g, "b").replace(/z|c(?=[ei])/g, "s").replace(/qu(?=[ei])|c|q/g, "k").replace(/ll/g, "y").replace(/(.)\1+/g, "$1").replace(/(?<=.{3})s$/, "");
const distance = (a: string, b: string) => {
  let row = Array.from({ length: b.length + 1 }, (_, index) => index);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next[j] = Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1));
    row = next;
  }
  return row[b.length];
};
const allowed = (length: number) => length >= 8 ? 2 : length >= 6 ? 1 : 0;

/** Qué tan lejos está un nombre de lo escrito: -1 si está igual, infinito si no se parece. "whole": lo escrito es solo el lugar. */
const farFrom = (name: string, written: string[], whole: boolean) => {
  const words = wordsOf(name);
  const size = words.length;
  if (size === 0 || written.length < size || whole && written.length !== size) return Infinity;
  const target = words.map(sound).join(" ");
  let best = Infinity;
  for (let start = 0; start + size <= written.length; start++) {
    const part = written.slice(start, start + size);
    if (part.join(" ") === words.join(" ")) return -1;
    const far = distance(part.map(sound).join(" "), target);
    if (far <= allowed(target.length)) best = Math.min(best, far);
  }
  return best;
};

/** Los lugares de una lista que se parecen a lo escrito: el que está igual, o los más parecidos. */
export const likePlaces = (written: string, names: string[], whole = false) => {
  const words = wordsOf(written);
  const near = names.map((name) => ({ name, far: farFrom(name, words, whole) })).filter(({ far }) => far < Infinity);
  const same = near.filter(({ far }) => far === -1).sort((a, b) => wordsOf(b.name).length - wordsOf(a.name).length);
  if (same.length > 0) return { same: same[0].name, near: [] as string[] };
  const closest = Math.min(...near.map(({ far }) => far));
  return { same: null, near: near.filter(({ far }) => far === closest).map(({ name }) => name) };
};

/** Se entendió el lugar, pero el cliente lo escribió con faltas. Si no lo escribió («la capital»), no hay nada que aclarar. */
export const misspelled = (name: string, said: string[]) => {
  const far = said.map((text) => farFrom(name, wordsOf(text), false));
  return !far.includes(-1) && far.some((value) => value < Infinity);
};

const namesIn = (codes: string[]) => [...new Map(codes.flatMap((code) => sectorNames[code]?.split("|") ?? []).map((name) => [plain(name), name])).values()].sort((a, b) => a.localeCompare(b, "es"));
/** Todos los sectores del municipio, con los de sus distritos: la gente dice «Jarabacoa» aunque su paraje sea de Manabao. */
export const sectorsOf = (province: string, municipality: string) => {
  const code = zoneCodes[`${province}/${municipality}`];
  return code ? namesIn(Object.keys(sectorNames).filter((other) => other.startsWith(code.slice(0, 4)))) : [];
};
/** Los que se le mandan para elegir. Si con los distritos son demasiados, solo los de su zona. */
export const sectorList = (province: string, municipality: string) => {
  const all = sectorsOf(province, municipality);
  return all.length <= 160 ? all : namesIn([zoneCodes[`${province}/${municipality}`]]);
};

export type PlaceField = "Provincia" | "Municipio" | "Sector";
const confirmed = /(?:quisiste decir|ou te vle di) \*([^*]+)\*(?:, (?:de|nan) ([^?]+))?\?/;
const listed = /^(\d{1,3})\. (.+)$/gm;
/** La tienda le preguntó si quiso decir un lugar: un «sí» es la respuesta, no una despedida. */
export const asksPlace = (text: string) => confirmed.test(text);
const isNo = (text: string) => /^\W*(no|non|nop|pa|ningun[oa]?|okenn)(?!\p{L})/iu.test(text);

/**
 * Lo que escribió el cliente, con lo que contestó a una lista o a un «¿quisiste decir…?» ya puesto en palabras:
 * «14» pasa a ser el sector número 14. Así se entiende igual más adelante, cuando se vuelve a leer la conversación.
 */
export function spellOut(messages: { fromStore: boolean; text: string }[], fieldOf: (text: string) => string | undefined, yes: (text: string) => boolean) {
  let block = "";
  let open = false;
  /** La última lista que se le mandó de cada dato, por si contesta con el número más tarde. */
  const lists: Partial<Record<PlaceField, RegExpMatchArray[]>> = {};
  return messages.map(({ fromStore, text }) => {
    if (fromStore) {
      block = open ? `${block}\n${text}` : text;
      open = true;
      return text;
    }
    const first = open;
    open = false;
    const field = fieldOf(block);
    if (field !== "Provincia" && field !== "Municipio" && field !== "Sector") return text;
    const mine = `Mi ${field.toLowerCase()} es`;
    const [, asked, town] = block.match(confirmed) ?? [];
    if (asked) return yes(text) ? `Sí. ${mine} ${asked}${field === "Sector" && town ? ` (municipio ${town})` : ""}` : isNo(text) && text.trim().length <= 20 ? `No, no es ${asked}` : text;
    const sent = [...block.matchAll(listed)];
    if (sent.length > 0) lists[field] = sent;
    const options = lists[field];
    if (!options) return text;
    const number = text.match(/^\W*(?:(?:el|la|n[uú]mero|no|nimewo)\W+)*(\d{1,3})\W*$/iu)?.[1];
    const chosen = number && options.find(([, position]) => Number(position) === Number(number))?.[2];
    if (chosen) return `${mine} ${chosen}`;
    // Después de la lista se le acepta como lo escriba: no todos los barrios están en ella.
    if (field !== "Sector" || !first || isNo(text) || /[?¿\n]/.test(text) || text.trim().length < 3 || text.trim().length > 60 || !/\p{L}{3}/u.test(text)) return text;
    const { same, near } = likePlaces(text, options.map(([, , name]) => name), true);
    return `${mine} ${same ?? (near.length === 1 ? near[0] : text.trim())}`;
  });
}

/** El sector que eligió o confirmó, lo último. */
export const chosenSector = (said: string[]) => said.map((text) => text.match(/Mi sector es (.+?)(?: \(municipio .+\))?$/)?.[1]).findLast(Boolean) ?? "";
const refused = (said: string[], name: string) => said.includes(`No, no es ${name}`);

/** Lo que falta aclarar de un lugar antes de guardarlo. */
export type PlaceDoubt = { field: PlaceField; name?: string; of?: string; options?: string[] };

/**
 * Revisa los lugares que se entendieron. Devuelve cómo quedan y, si algo está mal escrito o no se entendió, qué preguntarle:
 * si quiso decir otro, o la lista para que elija. "answer": lo que acaba de contestar, si se le preguntaba por ese dato.
 */
export function checkPlaces(given: { province: string; municipality: string; sector: string }, said: string[], answer: { field?: string; text: string; unclear: boolean }): { province: string; municipality: string; sector: string; doubt: PlaceDoubt | null } {
  let { province, municipality, sector } = given;
  const own = said.filter((text) => !text.startsWith("No, no es "));
  const result = (doubt: PlaceDoubt | null) => ({ province, municipality, sector, doubt });
  const provinces = Object.keys(zones);

  if (municipality && refused(said, municipality) && !own.some((text) => likePlaces(text, [municipality]).same)) municipality = "";
  if (province && refused(said, province) && !own.some((text) => likePlaces(text, [province]).same)) { province = ""; municipality = ""; }

  // «Santiago, Santiago»: la provincia y el municipio se llaman igual.
  if (province && !municipality && zones[province].includes(province) && own.some((text) => plain(text).split(plain(province)).length > 2)) municipality = province;
  const told = own.map((text) => text.match(/\(municipio (.+)\)$/)?.[1]).findLast(Boolean);
  if (province && !municipality && told && zones[province].includes(told)) municipality = told;

  if (!province) {
    if (answer.field !== "Provincia" || !answer.text) return result(null);
    const { same, near } = likePlaces(answer.text, provinces);
    const guess = same ?? (near.length === 1 ? near[0] : undefined);
    sector = "";
    return result(guess && !refused(said, guess) ? { field: "Provincia", name: guess } : { field: "Provincia", options: provinces });
  }
  if (!municipality) {
    if (misspelled(province, own)) return result({ field: "Provincia", name: province });
    if (answer.field !== "Municipio" || !answer.text) return result(null);
    const { same, near } = likePlaces(answer.text, zones[province]);
    const guess = same ?? (near.length === 1 ? near[0] : undefined);
    if (!guess) {
      // Contestó con su sector en vez del municipio: con el sector se sabe cuál es.
      const towns = zones[province].flatMap((town) => {
        const match = likePlaces(answer.text, namesIn([zoneCodes[`${province}/${town}`]]), true);
        const name = match.same ?? match.near[0];
        return name && !refused(said, name) ? [{ town, name, exact: Boolean(match.same) }] : [];
      });
      const best = towns.some(({ exact }) => exact) ? towns.filter(({ exact }) => exact) : towns;
      const main = best.length > 1 ? best.filter(({ town }) => town === province) : best;
      if (main.length === 1) return result({ field: "Sector", name: main[0].name, of: main[0].town });
      if (best.length > 1) return result({ field: "Municipio", of: province, options: best.map(({ town }) => town) });
    }
    return result(guess && !refused(said, guess) ? { field: "Municipio", name: guess, of: province } : { field: "Municipio", of: province, options: zones[province] });
  }
  if (zones[province].length > 1 ? misspelled(municipality, own) : misspelled(province, own)) return result(zones[province].length > 1 ? { field: "Municipio", name: municipality, of: province } : { field: "Provincia", name: province });

  const chosen = chosenSector(said);
  if (chosen && (!sector || likePlaces(sector, [chosen], true).near.length > 0 || plain(sector) === plain(chosen))) {
    sector = chosen;
    return result(null);
  }
  const written = sector || (answer.field === "Sector" ? answer.text : "");
  if (!written) return result(null);
  const names = sectorsOf(province, municipality);
  const { same, near } = likePlaces(written, names, Boolean(sector));
  if (same && !refused(said, same) && (sector || !answer.unclear)) {
    sector = same;
    return result(null);
  }
  const options = (same ? [same] : near).filter((name) => !refused(said, name));
  if (sector && options.length === 0 && !answer.unclear) return result(null);
  sector = "";
  if (options.length === 1) return result({ field: "Sector", name: options[0], of: municipality });
  return result({ field: "Sector", of: municipality, options: options.length > 1 && options.length <= 12 ? options : sectorList(province, municipality) });
}
