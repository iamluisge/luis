/** Colores para elegir al registrar un producto, con su muestra. */
export const colorSamples: Record<string, string> = {
  "Aguamarina": "#7fdbca", "Albaricoque": "#fbceb1", "Amarillo": "#ffd400", "Amarillo pastel": "#fdf3a7", "Amarillo neón": "#eaff00", "Aqua": "#5fd4d6", "Arena": "#d9c4a0", "Azul": "#1f5fd6", "Azul cielo": "#87ceeb", "Azul claro": "#a9cdf0", "Azul eléctrico": "#0a3cff", "Azul marino": "#14213d", "Azul oscuro": "#0b2a6b", "Azul pastel": "#bcd8ee", "Azul petróleo": "#17505c", "Azul rey": "#2743b8", "Azul turquesa": "#19b5c4",
  "Beige": "#e4d5b7", "Beige claro": "#f1e8d6", "Berenjena": "#4b2140", "Blanco": "#ffffff", "Blanco hueso": "#f3eee0", "Borgoña": "#6d1024", "Bronce": "#a97142",
  "Café": "#6b4226", "Camel": "#c19a6b", "Caoba": "#7a2e1d", "Caqui": "#b5a36f", "Celeste": "#8fd0f5", "Cereza": "#b5122b", "Champán": "#f0dfc0", "Chocolate": "#4a2a18", "Cian": "#00bcd4", "Ciruela": "#6a2c5a", "Cobre": "#b87333", "Coral": "#ff7f6b", "Crema": "#fbf3d9",
  "Denim": "#3f5f86", "Dorado": "#d4a52a", "Durazno": "#ffcba4",
  "Esmeralda": "#0f8a5f", "Fresa": "#e8455f", "Fucsia": "#e0218a",
  "Grafito": "#3b3d42", "Granate": "#7b1530", "Gris": "#8a8d91", "Gris claro": "#c9cccf", "Gris oscuro": "#505357", "Guinda": "#7a0f2b",
  "Hueso": "#ece5d3", "Índigo": "#3a2f8f", "Jade": "#1fa274", "Kaki": "#a89a63",
  "Ladrillo": "#a8432f", "Lavanda": "#c9b6e8", "Lila": "#c6a0dc", "Lima": "#b4e01f",
  "Madera": "#b07d4b", "Magenta": "#d4127f", "Malva": "#b784a7", "Marfil": "#fffbea", "Marrón": "#6f4526", "Marrón claro": "#a4754c", "Marrón oscuro": "#402513", "Melocotón": "#ffc3a0", "Menta": "#a8e6cf", "Morado": "#6f2da8", "Mostaza": "#d6a01d", "Multicolor": "conic-gradient(#e23,#fc0,#2b5,#09f,#82d,#e23)",
  "Naranja": "#ff7a00", "Naranja neón": "#ff5f1f", "Negro": "#111111", "Nude": "#e3bfa5",
  "Ocre": "#c4882a", "Oliva": "#6f7a2c", "Oro rosa": "#d9a08f",
  "Palo de rosa": "#d8a7a7", "Perla": "#eeebe4", "Plateado": "#c0c4c9", "Plomo": "#6c7075", "Púrpura": "#7d1f9c",
  "Rojo": "#d61f26", "Rojo vino": "#7a1428", "Rosa": "#f7a8c1", "Rosado": "#f58ab0", "Rosado claro": "#fcd0df", "Rosado neón": "#ff2f92", "Rosa viejo": "#c48793",
  "Salmón": "#fa9078", "Tabaco": "#8a5a2f", "Terracota": "#c65f3f", "Topo": "#8b7d72", "Transparente": "linear-gradient(45deg,#ddd 50%,#fff 50%)", "Turquesa": "#23c4bb",
  "Uva": "#5b2a6e", "Verde": "#1f9d45", "Verde agua": "#9fe0cc", "Verde claro": "#93d977", "Verde limón": "#b6e52c", "Verde menta": "#a5e3c3", "Verde militar": "#4f5a34", "Verde neón": "#39ff14", "Verde oliva": "#6b7433", "Verde oscuro": "#14532d", "Vino": "#6e1330", "Violeta": "#7f3fbf",
};

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim().replace(/\s+/g, " ");

/** Primero los que empiezan por lo escrito; luego los que tienen otra palabra que empieza así. */
export function matchingColors(text: string, used: string[]) {
  const query = plain(text);
  const names = Object.keys(colorSamples).filter((name) => !used.some((item) => plain(item) === plain(name)));
  const starts = names.filter((name) => plain(name).startsWith(query));
  return query ? [...starts, ...names.filter((name) => !starts.includes(name) && plain(name).includes(` ${query}`))] : starts;
}

/** El color de fondo de un estampado: «Negro con bolitas» es Negro. */
export const baseColor = (name: string) => Object.keys(colorSamples).filter((color) => plain(name) === plain(color) || plain(name).startsWith(`${plain(color)} `)).sort((first, second) => second.length - first.length)[0];

/** «Negro con bolitas», «Azul de rayas»: por el color no se distingue, hay que ver el dibujo. */
export const isPrint = (name: string) => !(name in colorSamples) && /(^| )(con|de|a) |estampad|floread|rayad|animal|flor(es|al)|cuadros|rayas|lunares/i.test(name);

/** "marron" se guarda como "Marrón"; un color que no esté en la lista queda como se escribió. */
export function colorName(text: string) {
  const known = Object.keys(colorSamples).find((name) => plain(name) === plain(text));
  const clean = text.trim().replace(/\s+/g, " ");
  return known ?? clean.charAt(0).toLocaleUpperCase("es") + clean.slice(1);
}
