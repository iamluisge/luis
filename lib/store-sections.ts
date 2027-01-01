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

const sectionBanners: Record<string, string> = { Mujer: "mujer", Hombre: "hombre", Hogar: "hogar", Muebles: "hogar", Decoración: "hogar", Cocina: "cocina", Moda: "ropa", Electrónica: "electronica", Belleza: "belleza", Accesorios: "carteras", Juguetes: "juguetes", Electrodomésticos: "electrodomesticos", Deportes: "deportes", Niños: "ninos", Ofertas: "ofertas", Herramientas: "herramientas" };
const categoryBanners: Partial<Record<Category, string>> = {
  "Ropa de mujer": "ropa", "Ropa de hombre": "hombre", "Ropa unisex": "ropa", "Ropa interior y pijamas": "ropa-interior", Calzado: "calzado",
  "Bolsos y carteras": "carteras", Accesorios: "carteras", "Cocina y comedor": "cocina",
  "Deportes y ejercicio": "deportes", "Camping y playa": "deportes", "Ropa de niños": "ninos", Bebés: "bebes",
  "Juguetes y juegos": "juguetes", Electrodomésticos: "electrodomesticos", "Climatización y abanicos": "electrodomesticos",
  ...Object.fromEntries(department("Hogar").slice(0, -2).filter((category) => category !== "Cocina y comedor").map((category) => [category, "hogar"])),
  ...Object.fromEntries(department("Electrónica").map((category) => [category, "electronica"])),
  ...Object.fromEntries(department("Belleza y salud").map((category) => [category, "belleza"])),
  ...Object.fromEntries(department("Ferretería y vehículos").map((category) => [category, "herramientas"])),
  "Vehículos y motocicletas": "vehiculos", Perfumes: "perfumes", Mascotas: "mascotas", "Fiestas y regalos": "regalos",
  "Papelería y oficina": "oficina", Libros: "oficina", "Arte y manualidades": "oficina",
};
/** El banner de lo que se está viendo: el de la categoría elegida o, si no tiene, el de la pestaña. Sin valor: todavía no tiene. */
export function bannerOf(section: StoreSection, category: Category | "Todo") {
  // En Hombre siempre va el suyo: los de zapatos, perfumes o ropa interior son de mujer.
  const name = (category !== "Todo" && section.name !== "Hombre" && categoryBanners[category]) || sectionBanners[section.name] || categoryBanners[section.name as Category];
  return name && `/neon/secciones/${name}.webp`;
}
