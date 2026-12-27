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

// El menú de la tienda, en orden.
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
