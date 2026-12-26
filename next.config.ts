import type { NextConfig } from "next";

const nextConfig: NextConfig = {
  // Los archivos del lector de rostros pesan: se descargan una vez y se quedan en el equipo.
  // Si alguno cambia, hay que cambiarle el nombre a la carpeta.
  headers: async () => [{ source: "/rostro/:path*", headers: [{ key: "Cache-Control", value: "public, max-age=31536000, immutable" }] }],
  images: {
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
