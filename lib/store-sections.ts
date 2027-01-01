import { departments, type Category, type Product } from "@/app/data/products";

/** none: no tiene género. Sin valor: todavía no lo han marcado. */
export const genders = [
  { value: "women", name: "Mujer" },
  { value: "men", name: "Hombre" },
  { value: "unisex", name: "Unisex" },
  { value: "none", name: "Sin género" },
] as const;
export type Gender = (typeof genders)[number]["value"];

export function isGender(value: unknown): value is Gender {
  return genders.some((gender) => gender.value === value);
}

export type StoreSection = {
  /** Lleva su traducción en lib/i18n.ts, igual que las categorías. */
  name: string;
  categories: readonly Category[];
  includes: (product: Product) => boolean;
};

const genderByCategory: Partial<Record<Category, Gender>> = { "Ropa de mujer": "women", "Ropa de hombre": "men", "Ropa unisex": "unisex" };

function forGender(name: string, gender: Gender, categories: Category[]): StoreSection {
  return {
    name,
    categories,
    includes: (product) => {
      const own = product.gender ?? genderByCategory[product.category];
      return own === gender || own === "unisex";
    },
  };
}

const ofCategories = (name: string, categories: readonly Category[]): StoreSection =>
  ({ name, categories, includes: (product) => categories.includes(product.category) });

const department = (name: (typeof departments)[number]["name"]): readonly Category[] => departments.find((item) => item.name === name)!.categories;

// El menú de la tienda («Categorías»), en orden.
export const storeSections: StoreSection[] = [
  { name: "Todo", categories: [], includes: () => true },
  forGender("Mujer", "women", ["Ropa de mujer", "Ropa unisex", "Ropa interior y pijamas", "Calzado", "Bolsos y carteras", "Joyería", "Belleza y maquillaje", "Perfumes"]),
  forGender("Hombre", "men", ["Ropa de hombre", "Ropa unisex", "Ropa interior y pijamas", "Calzado", "Relojes", "Cuidado personal", "Perfumes"]),
  ofCategories("Niños", ["Ropa de niños", "Bebés", "Juguetes y juegos"]),
  ofCategories("Hogar", department("Hogar")),
  ofCategories("Cocina", ["Cocina y comedor"]),
  ofCategories("Electrodomésticos", ["Electrodomésticos", "Climatización y abanicos"]),
  ofCategories("Electrónica", department("Electrónica")),
  ofCategories("Belleza", department("Belleza y salud")),
  ofCategories("Accesorios", department("Accesorios")),
  ofCategories("Juguetes", ["Juguetes y juegos"]),
  ofCategories("Deportes", ["Deportes y ejercicio", "Camping y playa"]),
  { name: "Ofertas", categories: [], includes: (product) => product.offerPrice !== undefined },
];

const fashion = ofCategories("Moda", [...department("Ropa y calzado"), ...department("Accesorios")]);
const named = (name: string) => storeSections.find((section) => section.name === name)!;
/** Las pestañas de arriba. Lo demás está en «Categorías». */
export const navSections = [storeSections[0], named("Hogar"), named("Cocina"), fashion, ...["Electrodomésticos", "Electrónica", "Juguetes", "Ofertas"].map(named)];
/** Una categoría suelta, con su propio nombre. */
const only = (category: Category) => ofCategories(category, [category]);
/** «Explora por categoría», en la portada. Mujer, Hombre y Niños van en el menú «Categorías», no aquí. Cada una con su foto en public/neon/categorias; al cambiar una foto, darle otro nombre. */
export const homeTiles: { section: StoreSection; photo: string }[] = [
  { section: named("Hogar"), photo: "hogar" },
  { section: named("Cocina"), photo: "olla-blanca" },
  { section: fashion, photo: "moda" },
  { section: named("Electrónica"), photo: "electronica" },
  { section: named("Juguetes"), photo: "juguetes" },
  { section: named("Belleza"), photo: "maquillaje" },
  { section: named("Electrodomésticos"), photo: "electrodomesticos" },
  { section: only("Calzado"), photo: "calzado" },
  { section: only("Perfumes"), photo: "belleza" },
  { section: only("Celulares y accesorios"), photo: "celulares" },
  { section: only("Bolsos y carteras"), photo: "bolsos" },
  { section: only("Muebles"), photo: "sofa" },
  { section: only("Relojes"), photo: "relojes" },
  { section: only("Ropa de cama y baño"), photo: "cama" },
  { section: only("Decoración"), photo: "decoracion" },
  { section: ofCategories("Herramientas", ["Herramientas", "Ferretería", "Electricidad", "Plomería", "Pintura", "Jardín y exteriores"]), photo: "herramientas" },
  { section: only("Joyería"), photo: "joyeria" },
  { section: only("Bebés"), photo: "bebes" },
  { section: named("Deportes"), photo: "deportes" },
  { section: only("Iluminación"), photo: "iluminacion" },
  { section: only("Audio y bocinas"), photo: "bocinas" },
  { section: only("Limpieza"), photo: "limpieza" },
  { section: only("Televisores y video"), photo: "televisores" },
  { section: only("Organización y almacenamiento"), photo: "organizacion" },
  { section: only("Computadoras y tabletas"), photo: "computadoras" },
  { section: only("Maletas y mochilas"), photo: "maletas" },
  { section: only("Videojuegos"), photo: "videojuegos" },
  { section: only("Mascotas"), photo: "mascotas" },
  { section: only("Vehículos y motocicletas"), photo: "vehiculos" },
  { section: only("Fiestas y regalos"), photo: "regalos" },
  { section: only("Papelería y oficina"), photo: "oficina" },
];

const sectionBanners: Record<string, string> = { Mujer: "mujer", Hombre: "hombre", Hogar: "hogar", Cocina: "cocina", Moda: "ropa", Electrónica: "electronica", Belleza: "belleza", Accesorios: "accesorios", Juguetes: "juguetes", Electrodomésticos: "electrodomesticos", Deportes: "deportes", Niños: "ninos", Ofertas: "ofertas", Herramientas: "herramientas" };
/** Cada categoría con su propia portada: ninguna repite la de otra. */
const categoryBanners: Record<Category, string> = {
  "Ropa de mujer": "ropa-mujer", "Ropa de hombre": "ropa-hombre", "Ropa de niños": "ropa-ninos", "Ropa unisex": "ropa-unisex", "Ropa interior y pijamas": "ropa-interior", Calzado: "calzado",
  Accesorios: "accesorios", "Bolsos y carteras": "carteras", "Maletas y mochilas": "maletas", Joyería: "joyeria", Relojes: "relojes",
  "Belleza y maquillaje": "maquillaje", "Cuidado personal": "cuidado-personal", Cabello: "cabello", Perfumes: "perfumes", "Salud y bienestar": "salud",
  Bebés: "bebes", "Juguetes y juegos": "juguetes",
  Hogar: "articulos-hogar", "Cocina y comedor": "cocina", Muebles: "muebles", Decoración: "decoracion", "Ropa de cama y baño": "cama-bano", Iluminación: "iluminacion", Limpieza: "limpieza", "Organización y almacenamiento": "organizacion", Electrodomésticos: "electrodomesticos", "Climatización y abanicos": "climatizacion",
  Electrónica: "electronica", "Celulares y accesorios": "celulares", "Computadoras y tabletas": "computadoras", "Audio y bocinas": "audio", "Televisores y video": "televisores", "Cámaras y seguridad": "camaras", Videojuegos: "videojuegos",
  Herramientas: "herramientas", Ferretería: "ferreteria", Electricidad: "electricidad", Plomería: "plomeria", Pintura: "pintura", "Jardín y exteriores": "jardin", "Vehículos y motocicletas": "vehiculos",
  "Deportes y ejercicio": "deportes", "Camping y playa": "camping", "Papelería y oficina": "oficina", Libros: "libros", "Instrumentos musicales": "instrumentos", "Arte y manualidades": "arte", Mascotas: "mascotas", "Fiestas y regalos": "regalos", "Navidad y temporada": "navidad", Otros: "otros",
};
/** En Hombre, estas salen con artículos de hombre. */
const menBanners: Partial<Record<Category, string>> = { Calzado: "calzado-hombre", Perfumes: "perfumes-hombre", "Ropa interior y pijamas": "ropa-interior-hombre" };
/** La portada de lo que se está viendo: la de la categoría elegida o, si no eligió, la de la pestaña. Las pestañas de una sola categoría usan la de ella. Sin valor: no tiene. */
export function bannerOf(section: StoreSection, category: Category | "Todo") {
  const name = category === "Todo"
    ? sectionBanners[section.name] ?? categoryBanners[section.name as Category]
    : (section.name === "Hombre" && menBanners[category]) || categoryBanners[category];
  return name && `/neon/portadas/${name}.webp`;
}
