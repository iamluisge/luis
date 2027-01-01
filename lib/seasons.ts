/** Las mismas de la base de datos: supabase/migrations/20261228230000_seasons.sql. */
export const seasons = [
  { value: "navidad", name: "Navidad" },
  { value: "reyes", name: "Día de Reyes" },
  { value: "san-valentin", name: "San Valentín" },
  { value: "independencia", name: "Independencia" },
  { value: "semana-santa", name: "Semana Santa" },
  { value: "madres", name: "Día de las Madres" },
  { value: "padres", name: "Día de los Padres" },
  { value: "verano", name: "Verano" },
  { value: "clases", name: "Regreso a clases" },
  { value: "halloween", name: "Halloween" },
  { value: "black-friday", name: "Black Friday" },
] as const;
export type Season = (typeof seasons)[number]["value"];

export function isSeason(value: unknown): value is Season {
  return seasons.some((season) => season.value === value);
}

export type Seasonal = { season?: Season | null; inventory_variants: { season?: Season | null }[] };
/** El producto completo es de esa temporada, o tiene algún diseño que lo es. */
export const hasSeason = (product: Seasonal, season: Season) => product.season === season || product.inventory_variants.some((variant) => variant.season === season);
