import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import ProblemReport from "@/components/problem-report";
import type { Translate } from "@/lib/i18n";

/** Las redes de Winkel. Sin enlace, el icono no sale. */
const networks = [
  { name: "Instagram", href: "https://www.instagram.com/winkeldr/", icon: "M7 2h10a5 5 0 0 1 5 5v10a5 5 0 0 1-5 5H7a5 5 0 0 1-5-5V7a5 5 0 0 1 5-5Zm0 2a3 3 0 0 0-3 3v10a3 3 0 0 0 3 3h10a3 3 0 0 0 3-3V7a3 3 0 0 0-3-3H7Zm5 3a5 5 0 1 1 0 10 5 5 0 0 1 0-10Zm0 2a3 3 0 1 0 0 6 3 3 0 0 0 0-6Zm5.3-3.6a1.3 1.3 0 1 1 0 2.6 1.3 1.3 0 0 1 0-2.6Z" },
  { name: "Facebook", href: "https://www.facebook.com/profile.php?id=61594088274143", icon: "M2 2h20v20h-6.8v-7.3h2.6l.4-3h-3V9.8c0-.9.3-1.5 1.5-1.5h1.6V5.6c-.3 0-1.2-.1-2.3-.1-2.3 0-3.9 1.400-3.9 4v2.2H9.500v3h2.6V22H2Z" },
];

/** Sin fondo y en colores para verse sobre negro. */
const brands = [
  { name: "gestevez", logo: "/marcas/gestevez-sin-fondo.webp", width: 560, height: 196 },
  { name: "Hammer Hardware", logo: "/marcas/hammer-sin-fondo.webp", width: 560, height: 213 },
  { name: "Scrubby", logo: "/marcas/scrubby-sin-fondo.webp", width: 560, height: 176 },
  { name: "Hormiga's", logo: "/marcas/hormigas-perrito.webp", width: 423, height: 420 },
];

const thisYear = () => new Intl.DateTimeFormat("en", { year: "numeric", timeZone: "America/Santo_Domingo" }).format(new Date());

export default function StoreFooter({ t }: { t: Translate }) {
  // La página se prepara al publicarla: al abrirla se pone el año del día, para que cambie solo cada enero.
  const [year, setYear] = useState(thisYear);
  useEffect(() => setYear(thisYear()), []);
  const links = networks.filter(({ href }) => href);
  return (
    <footer className="store-footer">
      <section className="store-brands" aria-labelledby="brands-title">
        <div className="brand-emblem"><Image src="/winkel-w.svg" alt="Winkel" width={270} height={280} /></div>
        <h2 id="brands-title">{t("Nuestras marcas")}</h2>
        {/* La luz que baja de la W a cada marca. */}
        <svg className="brand-lines" viewBox="0 0 1000 90" preserveAspectRatio="none" aria-hidden="true">
          {["brand-track", "brand-light"].map((kind) => [125, 375, 625, 875].map((x) => {
            const side = x < 500 ? 1 : -1;
            return <path key={kind + x} className={kind} pathLength="100" d={`M500 0V22Q500 45 ${500 - 23 * side} 45H${x + 23 * side}Q${x} 45 ${x} 68V90`} />;
          }))}
        </svg>
        <ul>{brands.map(({ name, logo, width, height }) => <li key={name}><Image src={logo} alt={name} width={width} height={height} /></li>)}</ul>
      </section>
      {links.length > 0 && (
        <nav aria-label={t("Redes sociales")}>
          {links.map(({ name, href, icon }) => <a key={name} href={href} target="_blank" rel="noreferrer" aria-label={name} title={name}><svg viewBox="0 0 24 24" aria-hidden="true"><path fillRule="evenodd" d={icon} /></svg></a>)}
        </nav>
      )}
      <ProblemReport t={t} />
      <div className="footer-legal">
        <p className="footer-links"><Link href="/privacidad">{t("Política de privacidad")}</Link></p>
        <p suppressHydrationWarning>© {year} Winkel<sup>®</sup>. {t("Todos los derechos reservados.")}</p>
        <p className="footer-winky"><Image src="/winky/carita.webp" alt="" width={480} height={483} /> Powered by <strong>Winky</strong> <span aria-hidden="true">✦</span> {t("Asistente virtual con inteligencia artificial")}</p>
      </div>
    </footer>
  );
}
