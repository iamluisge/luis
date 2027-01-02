/** Entiende qué quiere retirar de su pedido, dicho como habla la gente: «la estufa», «quítame el 3 y los candados», «una de las toallas». */

export type NamedLine = { name: string; option: string; quantity: number };
/** Las líneas a que se refiere (desde 1) y cuántas unidades quitar. Con varias líneas hay que preguntar cuál; sin cantidad, puede faltar saber cuántas. */
export type Removal = { lines: number[]; amount?: number };

export const plainWords = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/[^\p{L}\p{N}]+/gu, " ").trim().split(" ").filter(Boolean);

const numbers: Record<string, number> = { un: 1, una: 1, uno: 1, dos: 2, tres: 3, cuatro: 4, cinco: 5, seis: 6, siete: 7, ocho: 8, nueve: 9, diez: 10, once: 11, doce: 12, docena: 12, par: 2, youn: 1, yon: 1, de: 2, twa: 3, kat: 4, senk: 5, sis: 6, set: 7, uit: 8, nef: 9, dis: 10, onz: 11, douz: 12 };
/** «de» es dos en creol, pero en español no dice cantidad. */
const numberOf = (word: string) => word === "de" ? null : /^\d{1,3}$/.test(word) ? Number(word) : numbers[word] ?? null;
const all = /^(tod[oa]s?|amb[oa]s|complet[oa]s?|entero|tout|toulede)$/;
const remove = /^(retir\p{L}*|quit(?!o$)\p{L}*|saca\p{L}*|saque\p{L}*|elimin\p{L}*|borr[aeo]\p{L}*|cancel\p{L}*|wete|anile)$/u;
const filler = new Set("el la los las lo le les de del al a en me te se mi mis esa ese eso esas esos esta este esto estas estos con por para favor porfa porfavor gracias quiero deseo quisiera puedes puede podrias ya no nada si mas tambien bueno ok dale hola winky articulo articulos producto productos numero num no unidad unidades solo solamente interesa interesan vaya van va sa a yo mwen vle ou tanpri atik nimewo pa pou sel selman".split(" "));
/** Pide otra cosa, además o en vez de quitar: lo lee la IA. */
const other = /^(agreg\p{L}*|anad\p{L}*|pon\p{L}*|cambi\p{L}*|reempla\p{L}*|deja\p{L}*|dejo|excepto|menos|pero|cuant\p{L}*|cual\p{L}*|precio|cuesta|vale|tienen?|hay|sino|unicamente|ajoute|chanje|kite|konbyen|mete|kisa)$/u;

const stem = (word: string) => word.length > 4 ? word.replace(/(es|s)$/, "") : word.length > 3 ? word.replace(/s$/, "") : word;
const near = (one: string, two: string) => {
  if (Math.abs(one.length - two.length) > 1) return false;
  let start = 0;
  while (start < one.length && one[start] === two[start]) start += 1;
  let end = 0;
  while (end < Math.min(one.length, two.length) - start && one.at(-1 - end) === two.at(-1 - end)) end += 1;
  return Math.max(one.length, two.length) - start - end <= 1;
};
const sameWord = (said: string, word: string) => {
  const [one, two] = [stem(said), stem(word)];
  if (one === two || said === word) return true;
  if (/\d/.test(one + two)) return false;
  return one.length >= 4 && two.startsWith(one) || one.length >= 5 && near(one, two);
};

/** ¿Alguna palabra de lo dicho está en el nombre del artículo? */
export const mentions = (said: string, { name, option }: Pick<NamedLine, "name" | "option">) => {
  const words = plainWords(`${name} ${option}`);
  return plainWords(said).some((word) => !filler.has(word) && words.some((one) => sameWord(word, one)));
};

function readPart(said: string[], order: NamedLine[], allowed: number[]): Removal[] | null {
  const everything = said.some((word) => all.test(word));
  const words = said.filter((word) => !all.test(word) && !remove.test(word) && !filler.has(word));
  if (words.length === 0) return null;
  // Solo números: los de la lista. «Una» o «dos», con letras, puede ser cuántas.
  if (words.every((word) => /^\d{1,3}$/.test(word))) {
    const chosen = [...new Set(words.map(Number))];
    return chosen.every((number) => allowed.includes(number)) ? chosen.map((number) => ({ lines: [number], ...(everything ? { amount: order[number - 1].quantity } : {}) })) : null;
  }
  const lineWords = order.map(({ name, option }) => plainWords(`${name} ${option}`));
  const matching = (wanted: string[]) => {
    const found = allowed.filter((number) => wanted.every((word) => lineWords[number - 1].some((one) => sameWord(word, one))));
    const exact = found.filter((number) => plainWords(order[number - 1].name).every((one) => filler.has(one) || wanted.some((word) => sameWord(word, one))));
    return exact.length === 1 && found.length > 1 && !everything ? exact : found;
  };
  let found = matching(words);
  let amount: number | undefined;
  if (found.length === 0) {
    const said1 = words.filter((word) => numberOf(word) !== null);
    const named = words.filter((word) => numberOf(word) === null);
    if (said1.length !== 1 || named.length === 0) return null;
    const number = numberOf(said1[0])!;
    found = matching(named);
    // «11 estufa» es el número de la lista; «2 toallas», cuántas.
    if (found.includes(number) && /^\d/.test(said1[0]) && (found.length > 1 || number > order[found[0] - 1].quantity)) found = [number];
    else amount = number;
  }
  if (found.length === 0) return null;
  if (everything) return found.map((number) => ({ lines: [number], amount: order[number - 1].quantity }));
  // «Quita los 2 candados», y son dos artículos distintos: los dos.
  if (amount !== undefined && found.length > 1 && amount === found.reduce((sum, number) => sum + order[number - 1].quantity, 0)) return found.map((number) => ({ lines: [number], amount: order[number - 1].quantity }));
  return [{ lines: found, ...(amount === undefined ? {} : { amount }) }];
}

/** Lo que quiere retirar, o null si no está claro solo con las palabras. */
export function readRemoval(text: string, order: NamedLine[], allowed = order.map((_, index) => index + 1)): Removal[] | null {
  const words = plainWords(text);
  const removes = words.some((word) => remove.test(word)) || /\bno (la |lo |las |los |me )?(quiero|interesa)/.test(words.join(" "));
  if (words.length === 0 || /[?¿]/.test(text) || words.some((word) => other.test(word)) || !removes && words.some((word) => /^(quiero|deseo|quisiera|interesan?|solo|solamente|vle|si|wi)$/.test(word))) return null;
  const whole = readPart(words, order, allowed);
  if (whole) return whole;
  const parts = text.split(/[,;\n]|(?<!\p{L})(?:y|e|epi|ak|tambi[eé]n)(?!\p{L})/iu).map(plainWords).filter((part) => part.some((word) => !filler.has(word) && !remove.test(word)));
  if (parts.length < 2) return null;
  const read = parts.map((part) => readPart(part, order, allowed));
  return read.every((one) => one !== null) ? read.flat() : null;
}

/** Cuántas quitar, de las que tiene. */
export function readAmount(text: string, most: number): number | null {
  const words = plainWords(text);
  if (/[?¿]/.test(text) || words.length > 8) return null;
  if (words.some((word) => all.test(word))) return most;
  if (words.some((word) => /^(ningun[oa]?|anyen)$/.test(word))) return 0;
  const said = [...new Set(words.map(numberOf).filter((number) => number !== null))];
  return said.length === 1 && said[0] <= most ? said[0] : null;
}

export type Command = "cancel" | "show" | "finalize" | "continue";
const polite = "(?:winky|hola|ok|si|no|por|favor|porfa|porfavor|gracias|pues|entonces|mejor|ya|que|quiero|deseo|quisiera|puedes|puede|vamos|a|me|lo|la|le|tanpri|mwen|vle|wi|non)";
const thing = "(?:el|la|mi|mis|ese|este|esa|esta|eso|esto|todo|toda|tout|completo|completa|entero|entera|pedido|apartado|orden|compra|articulos|del|de|catalogo|yo|komand|rezevasyon|mwen|an|a)";
const orderly = (verb: string) => new RegExp(`^(?:${polite} )*(?:${verb})(?: (?:${thing}|${polite}|ahora|yo|tengo|llevo|en|como|va|esta|seguir|apartando|comprando|contigo))*$`);
const cancels = orderly("cancel(?:a|ar|alo|ala|arlo|arla|ame|amelo|amela|arme|armelo|emoslo|e|elo|en|enlo|enmelo)|anul(?:a|ar|alo|arlo|ame|amelo|e|elo)|anile(?: l)?");
/** «Elimina» o «quita» solo cancelan si dice que todo, o el pedido. */
const removesAll = orderly("(?:elimin|borr|quit)(?:a|ar|alo|arlo|ame|amelo|e|elo)|retire");
const shows = orderly("ver|verlo|enseñ\\w*|ensen\\w*|muestr\\w*|mostrar\\w*|mandame|enviame|dime|montre(?: m)?|voye|we");
const finalizes = orderly("finaliz\\w*|confirm\\w*|termin(?:a|ar|alo|arlo)|apart(?:a|alo|ala|amelo|amela|ar|arlo|elo|emelo)|envia(?:lo|melo)|mandamelo|fini|konfime(?: l)?|rezeve(?: l)?");
const continues = /^(?:(?:quiero|deseo|si|ok|dale|mejor|vamos a|mwen vle|wi) )*(?:seguir|sigue|sigamos|siga|continuar|continua|contigo|winky|kontinye|ave ou)(?: (?:apartando|comprando|contigo|con|winky|tu|atendiendome|atiendeme|por|favor))*$/;

const closing = /^(?:(?:eso|esto|es|seria|todo|por|hoy|ahora|ya|si+|listo|ok|okay|dale|perfecto|bien|claro|gracias|muchas|nada|mas|no|quiero|termine|terminamos|estoy|lista|regreso|vuelvo|luego|despues|tarde|manana|hasta|adios|bye|te|aviso|winky|se|tout|pou|jodi|a|wi|dako|mwen|m|fini|ap|tounen|pita|mesi|anpil|demen) ?)+$/;
const ends = /\b(?:todo|termine|terminamos|nada mas|hoy|ya|si+|listo|lista|ok|okay|dale|perfecto|bien|claro|gracias|regreso|vuelvo|luego|despues|mas tarde|manana|adios|bye|tout|fini|wi|dako|tounen|pita|mesi|demen)\b/;
/** Contesta que sí a «¿eso es todo por hoy?»: «eso es todo», «listo, regreso luego», «nada más, gracias». */
export const isDone = (text: string) => {
  const words = plainWords(text).join(" ");
  return !/[?¿]/.test(text) && closing.test(words) && ends.test(words) && !/\b(?:no es todo|quiero mas|todavia)\b/.test(words);
};

/** Lo que pide con todas sus letras, sobre su pedido o su apartado entero. Lo demás lo entiende la IA. */
export function readCommand(text: string): Command | null {
  const words = plainWords(text).join(" ");
  if (!words || words.split(" ").length > 11 || /\bno (?:me |lo |la |le |quiero |deseo )*cancel(?:es|e|ar\w*)\b/.test(words)) return null;
  if (cancels.test(words) || removesAll.test(words) && /\b(todo|toda|tout|pedido|apartado|orden|compra|komand)\b/.test(words)) return "cancel";
  if (shows.test(words) && /\b(pedido|apartado|orden|compra|tengo|llevo|komand|rezevasyon)\b/.test(words)) return "show";
  if (/[?¿]/.test(text)) return null;
  if (finalizes.test(words)) return "finalize";
  return continues.test(words) ? "continue" : null;
}

const catalogWord = /\b(?:c|k)at[aeo]l+[aeo]?g(?:o|os|ue|ues)?\b/;
const askCatalog = /\b(?:mand|envi|pas[ae]|muestr|mostrar|ensen|dame|dejame|compart|quiero|quisiera|deseo|necesito|ver|puedes?|podria|tienen?|hay|link|enlace|donde|voye|montre|vle|bezwen|gen|we)\w*\b/;
const everything = /^(?:.* )?(?:mand|envi|pas[ae]|muestr|ensen|quiero ver|puedo ver|ver)\w*(?: \w+){0,3} (?:todo lo que (?:hay|tienen?|venden?)|(?:toda )?la mercancia|(?:todos )?los (?:productos|articulos))(?: (?:disponibles?|que (?:hay|tienen?|venden?)|por favor|porfa))*$/;
/** Hablar del catálogo no es pedirlo: «ya vi el catálogo», «el catálogo no abre». */
const notAsking = /\b(?:ya (?:lo |la )?(?:vi|tengo|recibi)|no (?:me )?(?:abre|carga|funciona|sirve|sale)|del catalogo|en el catalogo|no (?:quiero|necesito))\b/;

/** Pide que le manden el catálogo. */
export function wantsCatalog(text: string) {
  const words = plainWords(text).join(" ");
  if (!words || words.length > 220) return false;
  if (!catalogWord.test(words)) return everything.test(words);
  return !notAsking.test(words) && (words.split(" ").length <= 3 || askCatalog.test(words.replace(catalogWord, "")));
}

/** Pregunta cuántos Winky puntos tiene o cómo los usa. */
export function asksPoints(text: string) {
  const words = plainWords(text).join(" ");
  return words.length > 0 && words.length <= 160 && /\b(?:(?:w[iy]n?[kq]u?[iey]+|wiki) (?:puntos?|points?|pwen)|(?:puntos?|pwen) (?:de )?w[iy]n?[kq]u?[iey]+|(?:mis|cuantos|los|tengo|hay|konbyen) (?:puntos|pwen)|puntos (?:tengo|acumulad\w*|ganad\w*)|pwen (?:mwen|m))\b/.test(words)
    && !/\bpuntos? (?:de (?:entrega|venta|encuentro|referencia))\b/.test(words);
}
