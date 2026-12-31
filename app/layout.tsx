import type { Metadata } from "next";
import type { ReactNode } from "react";
import AppGuard from "@/lib/app-guard";
import "./globals.css";
import "./winky-gags.css";

/**
 * El traductor del teléfono cambia los textos por su cuenta, y al actualizar la página React no encuentra lo que puso y
 * se cae. Se le pide que no traduzca, porque Winkel ya tiene creol e inglés; y si aun así lo hace, esto evita la caída.
 */
const translatorGuard = `(function(){var p=Node.prototype,r=p.removeChild,i=p.insertBefore;
p.removeChild=function(c){if(c&&c.parentNode!==this){if(c.parentNode)r.call(c.parentNode,c);return c}return r.call(this,c)};
p.insertBefore=function(n,b){if(b&&b.parentNode!==this){while(b&&b.parentNode!==this)b=b.parentNode;return i.call(this,n,b||null)}return i.call(this,n,b)}})()`;

/** Solo en la copia que revisan las tiendas de aplicaciones ("lib/practice.ts"): se dice a la vista y no sale en los buscadores. */
const isPractice = process.env.NEXT_PUBLIC_PRACTICE === "1";

export const metadata: Metadata = {
  ...(isPractice && { robots: { index: false, follow: false } }),
  metadataBase: new URL("https://www.winkel.com.do"),
  title: {
    default: "Winkel — Encuentra algo que te encante",
    template: "%s | Winkel",
  },
  description:
    "Una selección de cosas útiles y bonitas, con entrega local en República Dominicana.",
  other: { google: "notranslate" },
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
    <html lang="es" translate="no">
      <head><script dangerouslySetInnerHTML={{ __html: translatorGuard }} /></head>
      <body>
        <AppGuard />
        {children}
        {isPractice && <p className="practice-mark">Copia de práctica · datos inventados · Demo data</p>}
      </body>
    </html>
  );
}
