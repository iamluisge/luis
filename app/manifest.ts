import type { MetadataRoute } from "next";

/** Con esto la página se puede instalar como aplicación. La de Google Play abre esta misma dirección. */
export default function manifest(): MetadataRoute.Manifest {
  return {
    id: "/",
    name: "Winkel",
    short_name: "Winkel",
    description: "Encuentra algo que te encante, con entrega en República Dominicana.",
    lang: "es",
    start_url: "/?app=android",
    scope: "/",
    display: "standalone",
    background_color: "#0b0b0c",
    theme_color: "#0b0b0c",
    categories: ["shopping"],
    icons: [
      { src: "/app/icono-192.png", sizes: "192x192", type: "image/png" },
      { src: "/app/icono-512.png", sizes: "512x512", type: "image/png" },
      { src: "/app/icono-recortable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
