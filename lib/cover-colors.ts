/** Lo que hace falta de un producto para elegir su portada. */
type Item = {
  id: string;
  name: string;
  variants: { color: string; design: string }[];
  photos: { color: string; swatch?: string }[];
};

/** Cada tono y las palabras con que se nombra. */
const tones: Record<string, RegExp> = {
  azul: /^(azul|celeste|indigo|denim)/, turquesa: /^(turquesa|aqua|cian|menta)/, verde: /^(verde|oliva|salvia)/,
  blanco: /^(blanc|marfil|perla|transparente)/, crema: /^(crema|beige|arena|hueso|nude|champan)/, marron: /^(marron|camel|cafe|chocolate|conac|madera|bronce|caramelo)/,
  negro: /^negr/, gris: /^(gris|platead|plata|grafito|cromad)/, rojo: /^(roj|burdeos|vino|granate|borgona)/,
  rosa: /^(rosa|fucsia|coral|malva|magenta|salmon)/, morado: /^(morad|lila|violeta|lavanda|purpura|uva)/, amarillo: /^(amarill|mostaza|dorad|oro)/, naranja: /^(naranja|melocoton|terracota|cobre|ladrillo)/,
};
/** Cuánto se confunden de lejos dos tonos distintos; los demás, nada. */
const alike = new Map(([["blanco crema", 0.8], ["gris blanco", 0.5], ["crema marron", 0.4], ["rojo rosa", 0.4], ["morado rosa", 0.4], ["amarillo naranja", 0.4], ["azul turquesa", 0.3], ["turquesa verde", 0.3]] as const)
  .flatMap(([pair, weight]) => [[pair, weight], [pair.split(" ").reverse().join(" "), weight]] as const));

const words = (text: string) => text.toLocaleLowerCase("es").normalize("NFD").replace(/[\u0300-\u036f]/g, "").split(/[^a-z0-9]+/).filter((word) => word.length > 2);

/** El tono del color leído en la foto, para los que se llaman «Diseño 1». */
function toneOfSwatch(hex: string) {
  const [red, green, blue] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255);
  const top = Math.max(red, green, blue), low = Math.min(red, green, blue), light = (top + low) / 2, spread = top - low;
  if (spread < 0.1) return light > 0.82 ? "blanco" : light < 0.25 ? "negro" : "gris";
  if (light < 0.13) return "negro";
  const hue = 60 * (top === red ? ((green - blue) / spread + 6) % 6 : top === green ? (blue - red) / spread + 2 : (red - green) / spread + 4);
  if (hue < 50 && spread < 0.35) return light > 0.7 ? "crema" : "marron";
  return hue < 12 || hue >= 345 ? (light > 0.65 ? "rosa" : "rojo") : hue < 40 ? "naranja" : hue < 70 ? "amarillo" : hue < 160 ? "verde" : hue < 195 ? "turquesa" : hue < 255 ? "azul" : hue < 290 ? "morado" : "rosa";
}

function toneOf(name: string, swatch?: string) {
  for (const word of words(name)) {
    const tone = Object.keys(tones).find((key) => tones[key].test(word));
    if (tone) return tone;
  }
  return swatch ? toneOfSwatch(swatch) : "";
}

/**
 * Con qué color sale cada producto en la tienda. Antes salía siempre el primero en orden alfabético y los parecidos quedaban todos azules.
 * Compara los que empiezan por la misma palabra («Falda…») y reparte los tonos; los que más se parecen pesan más. Con los mismos productos sale siempre igual.
 */
export function coverColors(items: Item[]): Map<string, string> {
  const families = new Map<string, { id: string; words: Set<string>; options: { name: string; tone: string }[]; pattern: Set<string>; pick: number }[]>();
  for (const item of items) {
    const names = [...new Set(item.variants.map((variant) => variant.color || variant.design))];
    const options = names.flatMap((name) => {
      const photo = item.photos.find((candidate) => candidate.color === name);
      return name && photo ? [{ name, tone: toneOf(name, photo.swatch) }] : [];
    });
    const [kind = "", ...rest] = words(item.name);
    if (options.length === 0) continue;
    const member = { id: item.id, words: new Set(rest), options, pattern: new Set(options.flatMap(({ name }) => words(name))), pick: 0 };
    const family = families.get(kind.replace(/s$/, ""));
    if (family) family.push(member);
    else families.set(kind.replace(/s$/, ""), [member]);
  }

  const covers = new Map<string, string>();
  for (const family of families.values()) {
    // Primero los que tienen menos de dónde elegir.
    family.sort((first, second) => first.options.length - second.options.length || (first.id < second.id ? -1 : 1));
    const shared = (first: Set<string>, second: Set<string>) => [...first].filter((word) => second.has(word)).length;
    const weights = family.map((one) => family.map((other) => 1 + 3 * Math.min(2, shared(one.words, other.words)) + Math.min(4, shared(one.pattern, other.pattern)) / 2));
    // La primera vuelta coloca a cada uno mirando los ya puestos; las demás lo corrigen mirando a todos.
    for (let round = 0; round < 4; round += 1) {
      family.forEach((member, index) => {
        let best = Infinity;
        member.options.forEach(({ tone }, option) => {
          if (!tone && option > 0) return;
          let cost = 0;
          family.forEach((other, place) => {
            if (place === index || (round === 0 && place > index)) return;
            const theirs = other.options[other.pick].tone;
            if (!tone || !theirs) return;
            if (tone === theirs) cost += weights[index][place];
            else cost += weights[index][place] * (alike.get(`${tone} ${theirs}`) ?? 0);
          });
          if (cost < best - 1e-9) { best = cost; member.pick = option; }
        });
      });
    }
    for (const member of family) covers.set(member.id, member.options[member.pick].name);
  }
  return covers;
}
