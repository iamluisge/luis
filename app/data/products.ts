export type Category = "Hogar" | "Tecnología" | "Moda" | "Accesorios";

export type ProductVariant = {
  color: string;
  design: string;
  size: string;
  stock: number;
};

export type ProductPhoto = {
  color: string;
  url: string;
  sort_order: number;
};

export type Product = {
  id: string;
  name: string;
  description: string;
  category: Category;
  price: number;
  emoji: string;
  color: string;
  badge?: string;
  variants?: ProductVariant[];
  photos?: ProductPhoto[];
};

export const products: Product[] = [
  {
    id: "termo-nomada",
    name: "Termo Nómada",
    description: "Acero inoxidable · 500 ml",
    category: "Accesorios",
    price: 1290,
    emoji: "🥤",
    color: "peach",
    badge: "Favorito",
  },
  {
    id: "lampara-nube",
    name: "Lámpara Nube",
    description: "Luz cálida para tus espacios",
    category: "Hogar",
    price: 2450,
    emoji: "💡",
    color: "lilac",
    badge: "Nuevo",
  },
  {
    id: "audifonos-pulse",
    name: "Audífonos Pulse",
    description: "Bluetooth · Sonido envolvente",
    category: "Tecnología",
    price: 3890,
    emoji: "🎧",
    color: "mint",
  },
  {
    id: "bolso-diario",
    name: "Bolso Diario",
    description: "Lona resistente · Color natural",
    category: "Moda",
    price: 1790,
    emoji: "👜",
    color: "sand",
    badge: "Más vendido",
  },
  {
    id: "taza-manana",
    name: "Taza Mañana",
    description: "Cerámica artesanal · 350 ml",
    category: "Hogar",
    price: 850,
    emoji: "☕",
    color: "butter",
  },
  {
    id: "reloj-mini",
    name: "Reloj Mini",
    description: "Diseño minimalista · Resistente al agua",
    category: "Accesorios",
    price: 4250,
    emoji: "⌚",
    color: "blue",
  },
  {
    id: "camara-instant",
    name: "Cámara Instant",
    description: "Captura momentos al instante",
    category: "Tecnología",
    price: 5990,
    emoji: "📸",
    color: "pink",
    badge: "Pocas unidades",
  },
  {
    id: "gafas-sol",
    name: "Gafas Sol",
    description: "Protección UV · Estilo atemporal",
    category: "Moda",
    price: 2150,
    emoji: "🕶️",
    color: "green",
  },
];
