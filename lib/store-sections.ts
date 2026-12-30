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
/** «Explora por categoría», en la portada. Cada una con su foto de public/fotos-menu. onlyMonth: solo sale en ese mes. */
export const homeTiles: { section: StoreSection; photo: string; onlyMonth?: number }[] = [
  { section: named("Hogar"), photo: "hogar" },
  { section: named("Cocina"), photo: "cocina" },
  { section: fashion, photo: "moda" },
  { section: named("Electrónica"), photo: "electronica" },
  { section: named("Juguetes"), photo: "juguetes" },
  { section: named("Belleza"), photo: "belleza" },
  { section: named("Mujer"), photo: "mujer" },
  { section: named("Hombre"), photo: "hombre" },
  { section: named("Niños"), photo: "ninos" },
  { section: named("Electrodomésticos"), photo: "electrodomesticos" },
  { section: ofCategories("Calzado", ["Calzado"]), photo: "calzado" },
  { section: named("Accesorios"), photo: "accesorios" },
  { section: ofCategories("Perfumes", ["Perfumes"]), photo: "perfumes" },
  { section: ofCategories("Bebés", ["Bebés"]), photo: "bebes" },
  { section: named("Deportes"), photo: "deportes" },
  { section: ofCategories("Herramientas", ["Herramientas", "Ferretería", "Electricidad", "Plomería", "Pintura", "Jardín y exteriores"]), photo: "herramientas" },
  { section: ofCategories("Vehículos", ["Vehículos y motocicletas"]), photo: "vehiculos" },
  { section: ofCategories("Oficina", ["Papelería y oficina", "Libros", "Arte y manualidades"]), photo: "oficina" },
  { section: ofCategories("Mascotas", ["Mascotas"]), photo: "mascotas" },
  { section: ofCategories("Regalos", ["Fiestas y regalos"]), photo: "regalos" },
  { section: ofCategories("Navidad", ["Navidad y temporada"]), photo: "navidad", onlyMonth: 12 },
];

const sectionBanners: Record<string, string> = { Mujer: "mujer", Hombre: "hombre", Hogar: "hogar", Cocina: "cocina", Moda: "ropa", Electrónica: "electronica", Belleza: "belleza", Accesorios: "carteras", Juguetes: "juguetes", Electrodomésticos: "electrodomesticos", Deportes: "deportes", Niños: "ninos", Ofertas: "ofertas", Calzado: "calzado", Perfumes: "perfumes", Bebés: "bebes", Herramientas: "herramientas", Vehículos: "vehiculos", Oficina: "oficina", Mascotas: "mascotas", Regalos: "regalos" };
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
  const name = (category !== "Todo" && section.name !== "Hombre" && categoryBanners[category]) || sectionBanners[section.name];
  return name && `/banners/${name}.webp`;
}
