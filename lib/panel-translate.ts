import type { Language } from "@/lib/i18n";

/** El español es la clave; lo que cambia dentro de la frase va como {0}, {1}… Los diccionarios están en lib/panel-texts. */
export type Dictionary = Record<string, string>;

const months: Record<Exclude<Language, "es">, string[]> = {
  en: ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"],
  ht: ["janvye", "fevriye", "mas", "avril", "me", "jen", "jiyè", "out", "septanm", "oktòb", "novanm", "desanm"],
};
const days: Record<Exclude<Language, "es">, string[]> = {
  en: ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"],
  ht: ["dimanch", "lendi", "madi", "mèkredi", "jedi", "vandredi", "samdi"],
};
const spanishMonths = ["enero", "febrero", "marzo", "abril", "mayo", "junio", "julio", "agosto", "septiembre", "octubre", "noviembre", "diciembre"];
const spanishDays = ["domingo", "lunes", "martes", "miércoles", "jueves", "viernes", "sábado"];
const dayWords = spanishDays.join("|");
const monthWords = spanishMonths.join("|");
const datePattern = new RegExp(`(?:(${dayWords}),? (?:el )?)?(\\d{1,2}) de (${monthWords})(?: de (\\d{4}))?`, "gi");
const dayPattern = new RegExp(`^(${dayWords})$`, "i");
const monthPattern = new RegExp(`^(${monthWords})( de)?( \\d{4})?$`, "i");
const shortMonth = new RegExp(`^(\\d{1,2}) (${spanishMonths.map((month) => month.slice(0, 3)).join("|")})$`, "i");
const capital = (text: string) => text.charAt(0).toUpperCase() + text.slice(1);
const escaped = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");

/** Pasa al otro idioma los textos del panel, tal como salen en pantalla. Lo que no conoce lo deja igual: nombres, notas, direcciones. */
export function translatorFor(language: Exclude<Language, "es">, dictionary: Dictionary) {
  const cache = new Map<string, string>();
  const patterns = Object.entries(dictionary).filter(([key]) => /\{\d+\}/.test(key)).map(([key, target]) => {
    const pieces = key.split(/\{\d+\}/);
    const longest = pieces.reduce((first, second) => second.length > first.length ? second : first, "").trim();
    // «{0} de {1}» también es «Juan de León»: con tan poco texto fijo solo vale si empieza con un número.
    const weak = !/[a-záéíóúñ]{4}/i.test(pieces.join(" "));
    return { longest, size: pieces.join("").length, order: [...key.matchAll(/\{(\d+)\}/g)].map((match) => Number(match[1])), expression: new RegExp(`^${pieces.map(escaped).join(weak ? "([\\d.,:]+(?: [ap]\\. m\\.)?|RD\\$[\\d.,]+)" : "([\\s\\S]+?)")}$`), target };
  }).sort((first, second) => second.size - first.size);

  const dates = (text: string) => {
    if (dayPattern.test(text)) return capital(days[language][spanishDays.indexOf(text.toLowerCase())]);
    const month = monthPattern.exec(text);
    if (month) return `${capital(months[language][spanishMonths.indexOf(month[1].toLowerCase())])}${month[3] ?? ""}`;
    const short = shortMonth.exec(text);
    if (short) {
      const name = months[language][spanishMonths.findIndex((item) => item.startsWith(short[2].toLowerCase()))].slice(0, language === "en" ? 3 : 4);
      return language === "en" ? `${name} ${short[1]}` : `${short[1]} ${name}`;
    }
    return text.replace(datePattern, (_all, day: string | undefined, number: string, name: string, year: string | undefined) => {
      const word = months[language][spanishMonths.indexOf(name.toLowerCase())];
      const week = day ? days[language][spanishDays.indexOf(day.toLowerCase())] : "";
      return language === "en" ? `${week && `${week}, `}${word} ${number}${year ? `, ${year}` : ""}` : `${week && `${week} `}${number} ${word}${year ? ` ${year}` : ""}`;
    });
  };

  function words(text: string, deep: number): string {
    const saved = cache.get(text);
    if (saved !== undefined) return saved;
    let result = Object.hasOwn(dictionary, text) ? dictionary[text] : undefined;
    if (result === undefined && deep < 3) {
      for (const { longest, order, expression, target } of patterns) {
        if (!text.includes(longest)) continue;
        const match = expression.exec(text);
        if (!match) continue;
        const values = Object.fromEntries(order.map((number, index) => [number, words(match[index + 1], deep + 1)]));
        result = target.replace(/\{(\d+)\}/g, (_all, number: string) => values[Number(number)]);
        break;
      }
      if (result === undefined && text.includes(" · ")) result = text.split(" · ").map((part) => words(part, deep + 1)).join(" · ");
    }
    // «12 clientes»: el número se queda y se traduce lo demás.
    const counted = result === undefined && deep < 3 && /^([\d.,]+) (.+)$/.exec(text);
    if (counted && Object.hasOwn(dictionary, counted[2])) result = `${counted[1]} ${dictionary[counted[2]]}`;
    result ??= dates(text);
    if (cache.size > 5000) cache.clear();
    cache.set(text, result);
    return result;
  }

  return (full: string) => {
    const text = full.replace(/\s+/g, " ").trim();
    if (!/[a-záéíóúñ]{2}/i.test(text)) return full;
    const result = words(text, 0);
    return result === text ? full : `${/^\s/.test(full) ? " " : ""}${result}${/\s$/.test(full) ? " " : ""}`;
  };
}
