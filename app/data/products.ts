// Cada categoría lleva su traducción en lib/i18n.ts.
export const departments = [
  { name: "Ropa y calzado", categories: ["Ropa de mujer", "Ropa de hombre", "Ropa de niños", "Ropa unisex", "Ropa interior y pijamas", "Calzado"] },
  { name: "Accesorios", categories: ["Accesorios", "Bolsos y carteras", "Maletas y mochilas", "Joyería", "Relojes"] },
  { name: "Belleza y salud", categories: ["Belleza y maquillaje", "Cuidado personal", "Cabello", "Perfumes", "Salud y bienestar"] },
  { name: "Bebés y niños", categories: ["Bebés", "Juguetes y juegos"] },
  { name: "Hogar", categories: ["Hogar", "Cocina y comedor", "Muebles", "Decoración", "Ropa de cama y baño", "Iluminación", "Limpieza", "Organización y almacenamiento", "Electrodomésticos", "Climatización y abanicos"] },
  { name: "Electrónica", categories: ["Electrónica", "Celulares y accesorios", "Computadoras y tabletas", "Audio y bocinas", "Televisores y video", "Cámaras y seguridad", "Videojuegos"] },
  { name: "Ferretería y vehículos", categories: ["Herramientas", "Ferretería", "Electricidad", "Plomería", "Pintura", "Jardín y exteriores", "Vehículos y motocicletas"] },
  { name: "Otros departamentos", categories: ["Deportes y ejercicio", "Camping y playa", "Papelería y oficina", "Libros", "Instrumentos musicales", "Arte y manualidades", "Mascotas", "Fiestas y regalos", "Navidad y temporada", "Otros"] },
] as const;

export type Category = (typeof departments)[number]["categories"][number];

export const categories: readonly Category[] = departments.flatMap((department): readonly Category[] => department.categories);

export type ProductVariant = {
  id?: string;
  color: string;
  design: string;
  size: string;
  stock: number;
  /** Sin unidades libres, pero con unidades en carritos que pueden volver. */
  reserved?: boolean;
};

export type ProductPhoto = {
  color: string;
  url: string;
  sort_order: number;
  /** Color real del producto en esta foto (#rrggbb). */
  swatch?: string;
};

export type Product = {
  id: string;
  name: string;
  description: string;
  category: Category;
  /** Sin valor: todavía no lo han marcado. */
  gender?: "women" | "men" | "unisex" | "none";
  price: number;
  /** Está en oferta: cuesta esto y no suma para el descuento por monto. */
  offerPrice?: number;
  /** Cuándo termina la oferta, si tiene fecha. */
  offerKind?: "offer" | "clearance";
  offerEndsAt?: string;
  emoji: string;
  color: string;
  /** Etiquetas de la foto, de la más importante a la menos. */
  badges?: string[];
  variants?: ProductVariant[];
  photos?: ProductPhoto[];
  /** El color, o el diseño, con el que sale en la tienda antes de que el cliente elija otro. */
  cover?: string;
};

export const products: Product[] = [
  {
    id: "termo-nomada",
    name: "Termo Nómada",
    description: "Acero inoxidable · 500 ml",
    category: "Cocina y comedor",
    price: 1290,
    emoji: "🥤",
    color: "peach",
    badges: ["Favorito"],
  },
  {
    id: "lampara-nube",
    name: "Lámpara Nube",
    description: "Luz cálida para tus espacios",
    category: "Iluminación",
    price: 2450,
    emoji: "💡",
    color: "lilac",
    badges: ["Nuevo"],
  },
  {
    id: "audifonos-pulse",
    name: "Audífonos Pulse",
    description: "Bluetooth · Sonido envolvente",
    category: "Audio y bocinas",
    price: 3890,
    emoji: "🎧",
    color: "mint",
  },
  {
    id: "bolso-diario",
    name: "Bolso Diario",
    description: "Lona resistente · Color natural",
    category: "Bolsos y carteras",
    price: 1790,
    emoji: "👜",
    color: "sand",
    badges: ["Más vendido"],
  },
  {
    id: "taza-manana",
    name: "Taza Mañana",
    description: "Cerámica artesanal · 350 ml",
    category: "Cocina y comedor",
    price: 850,
    emoji: "☕",
    color: "butter",
  },
  {
    id: "reloj-mini",
    name: "Reloj Mini",
    description: "Diseño minimalista · Resistente al agua",
    category: "Relojes",
    price: 4250,
    emoji: "⌚",
    color: "blue",
  },
  {
    id: "camara-instant",
    name: "Cámara Instant",
    description: "Captura momentos al instante",
    category: "Cámaras y seguridad",
    price: 5990,
    emoji: "📸",
    color: "pink",
    badges: ["Pocas unidades"],
  },
  {
    id: "gafas-sol",
    name: "Gafas Sol",
    description: "Protección UV · Estilo atemporal",
    category: "Accesorios",
    price: 2150,
    emoji: "🕶️",
    color: "green",
  },
];
