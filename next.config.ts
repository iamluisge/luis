import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // En desarrollo, los errores del navegador también salen en la ventana del servidor.
  experimental: { browserDebugInfoInTerminal: true },
  // Los dibujos y las letras con que se arman las fotos de las alertas: sin esto no viajan al servidor con quien manda los mensajes.
  outputFileTracingIncludes: Object.fromEntries(["whatsapp-queue", "customer-reminders", "location-request", "cron/avisos"].map((route) => [`/api/${route}`, ["./public/correo/alerta.jpg", "./public/correo/policia.jpg", "./public/letras/*.ttf"]])),
  // Los archivos del lector de rostros y del de códigos de barra pesan: se descargan una vez y se quedan en el equipo.
  // Si alguno cambia, hay que cambiarle el nombre a la carpeta o al archivo.
  // Los dibujos y sonidos de Winky se guardan un día, y mientras se comprueba si cambiaron se usan los guardados.
  headers: async () => [
    ...["/rostro/:path*", "/lector/:path*"].map((source) => ({ source, headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] })),
    { source: "/winky/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=86400, stale-while-revalidate=2592000" }] },
  ],
  // Una sola dirección: la dirección oficial lleva "www". Sin "www" el navegador guarda aparte la sesión, las cuentas y el carrito.
  // Las rutas de /api no se mueven, porque otros servicios las llaman directamente.
  redirects: async () => [
    // El QR de la hoja de embalaje, que viene en mayúsculas para que salga más sencillo.
    { source: "/p/:code(\\d{13})", destination: "/admin/despacho?paquete=:code", permanent: false },
    { source: "/:path((?!api/).*)", has: [{ type: "host", value: "winkel.com.do" }], destination: "https://www.winkel.com.do/:path", permanent: false }],
  // El lector de rostros carga piezas de una forma que el compilador no entiende y avisa en cada página. Funciona bien.
  webpack: (config) => {
    config.ignoreWarnings = [...(config.ignoreWarnings ?? []), { module: /@vladmandic[\\/]face-api/, message: /Critical dependency/ }];
    return config;
  },
  images: {
    // 90 es la de las portadas; 75, la de todo lo demás.
    qualities: [75, 90],
    // Cada foto se guarda con un nombre único y no cambia: una vez achicada, queda lista un mes. Sin esto se achicaba otra vez cada hora.
    minimumCacheTTL: 2678400,
    remotePatterns: [
      {
        protocol: "https",
        hostname: "images.unsplash.com",
      },
      {
        protocol: "https",
        hostname: "*.supabase.co",
        pathname: "/storage/v1/object/public/product-images/**",
      },
    ],
  },
};

export default nextConfig;
