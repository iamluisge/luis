import type { Metadata } from "next";
import type { ReactNode } from "react";
import "./globals.css";

export const metadata: Metadata = {
  metadataBase: new URL("https://www.winkel.com.do"),
  title: {
    default: "Winkel — Encuentra algo que te encante",
    template: "%s | Winkel",
  },
  description:
    "Una selección de cosas útiles y bonitas, con entrega local en República Dominicana.",
  openGraph: {
    title: "Winkel — Encuentra algo que te encante",
    description: "Descubre tus próximos favoritos.",
    type: "website",
    locale: "es_DO",
  },
};

export default function RootLayout({
  children,
}: Readonly<{
  children: ReactNode;
}>) {
  return (
    <html lang="es">
      <body>{children}</body>
    </html>
  );
}
