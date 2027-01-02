import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import type { ReactNode } from "react";

export const metadata: Metadata = { title: "Política de privacidad" };
const whatsapp = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");

const icons = {
  user: "M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8ZM4.5 20a7.5 7.5 0 0 1 15 0",
  bag: "M5 8h14l1 12H4L5 8ZM9 10V7a3 3 0 0 1 6 0v3",
  pin: "M12 21s7-6.2 7-11a7 7 0 1 0-14 0c0 4.8 7 11 7 11ZM12 12.5a2.5 2.5 0 1 0 0-5 2.5 2.5 0 0 0 0 5Z",
  chat: "M4 5h16v11H9l-5 4V5ZM8 9h8M8 12h5",
  device: "M7 3h10v18H7V3ZM11 18h2",
  camera: "M4 8h3l2-3h6l2 3h3v11H4V8ZM12 16.5a3.5 3.5 0 1 0 0-7 3.5 3.5 0 0 0 0 7Z",
  truck: "M3 6h11v10H3V6ZM14 10h4l3 3v3h-7v-6ZM7 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4ZM17 19a2 2 0 1 0 0-4 2 2 0 0 0 0 4Z",
  card: "M3 6h18v12H3V6ZM3 10h18M7 15h3",
  bell: "M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2ZM10 21h4",
  shield: "M12 3l8 3v5c0 5-3.5 8.5-8 10-4.5-1.5-8-5-8-10V6l8-3ZM9 12l2 2 4-4",
  server: "M4 5h16v6H4V5ZM4 13h16v6H4v-6ZM8 8h.01M8 16h.01",
  mail: "M3 6h18v12H3V6ZM3 7l9 7 9-7",
  spark: "M12 3l2 6 6 2-6 2-2 6-2-6-6-2 6-2 2-6Z",
  map: "M3 6l6-2 6 2 6-2v14l-6 2-6-2-6 2V6ZM9 4v14M15 6v14",
  clock: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM12 7v5l3 2",
  lock: "M5 11h14v10H5V11ZM8 11V8a4 4 0 0 1 8 0v3M12 15v2",
  hand: "M4 20h4l11-11-4-4L4 16v4ZM13 7l4 4",
  adult: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM8 10v5M11 12a1.5 1.5 0 1 0 3 0 1.5 1.5 0 0 0-3 0ZM11 14.5a1.5 1.5 0 1 0 3 0M16.5 11v3M15 12.5h3",
  globe: "M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18ZM3 12h18M12 3c5 5 5 13 0 18M12 3c-5 5-5 13 0 18",
  law: "M12 4v16M7 20h10M5 7h14M5 7l-3 6h6L5 7ZM19 7l-3 6h6l-3-6Z",
};
type Card = { icon: keyof typeof icons; title: string; text: ReactNode };

const kept: Card[] = [
  { icon: "user", title: "Tu cuenta", text: "Nombre, apellido, teléfono, correo, usuario y dirección de entrega. La contraseña se guarda cifrada y nadie en Winkel puede verla. También la fecha en que aceptaste esta política y confirmaste tu edad." },
  { icon: "bag", title: "Tus compras", text: "Pedidos, facturas, pagos, comprobantes que subes, devoluciones, saldo a favor, Winky puntos y opiniones con sus fotos." },
  { icon: "pin", title: "Tu ubicación", text: "Solo si tú la compartes para la entrega. No te seguimos ni la leemos cuando no usas la aplicación." },
  { icon: "chat", title: "Lo que nos escribes", text: "Mensajes de WhatsApp y de la página, reportes de problemas y las fotos que mandas para buscar un artículo." },
  { icon: "device", title: "Datos técnicos", text: "Tipo de equipo y navegador cuando reportas un problema, y la dirección de internet, que usamos para la seguridad y para saber desde qué país nos visitas. Mientras tienes la página abierta, vemos que estás conectado y en qué parte estás, como el inicio o el carrito. Eso se borra a los 2 días." },
  { icon: "camera", title: "Tu cámara y tu rostro", text: "La cámara se usa solo cuando tú la abres. Si activas la entrada con tu rostro, sus medidas se quedan en tu equipo y no nos llegan. Como cliente, nunca usamos tu micrófono." },
];
const uses: Card[] = [
  { icon: "user", title: "Abrir tu cuenta", text: "Para que comprar te sea más fácil." },
  { icon: "chat", title: "Atenderte", text: "Cuando nos escribes o pides ayuda." },
  { icon: "truck", title: "Entregar tus pedidos", text: "Prepararlos y llevarlos a tu dirección." },
  { icon: "card", title: "Comprobar tus pagos", text: "Para que todo quede a tu nombre." },
  { icon: "bell", title: "Avisarte", text: "De tus pedidos y de nuestras ofertas." },
  { icon: "shield", title: "Evitar fraudes", text: "Y cuidar tu cuenta." },
];
const shared: Card[] = [
  { icon: "server", title: "Alojamiento", text: "Donde se guardan los datos y funciona la página." },
  { icon: "chat", title: "WhatsApp", text: "Envía y recibe los mensajes." },
  { icon: "mail", title: "Correo electrónico", text: "Para enviarte los correos." },
  { icon: "spark", title: "Inteligencia artificial", text: "Ayuda a Winky, nuestra asistente virtual, a entender tus mensajes y tus fotos, y a contestarte con su voz." },
  { icon: "map", title: "Mapas", text: "Para buscar direcciones y mostrar el mapa." },
  { icon: "truck", title: "Quien te entrega", text: "Ve tu nombre, teléfono y dirección." },
  { icon: "law", title: "Las autoridades", text: "Solo si lo exigen por ley." },
  { icon: "globe", title: "Fuera del país", text: "Algunos de estos proveedores guardan la información fuera de República Dominicana." },
];
const more: Card[] = [
  { icon: "clock", title: "Cuánto tiempo", text: "Mientras tengas tu cuenta. Si pides que la eliminemos, borramos tus datos personales. Las facturas y los pagos se conservan el tiempo que exige la ley, sin usarse para nada más." },
  { icon: "lock", title: "Seguridad", text: "Los datos viajan cifrados y solo puede verlos el personal que los necesita para su trabajo." },
  { icon: "hand", title: "Tus derechos", text: <>Puedes ver y corregir tus datos en Mi cuenta, y <Link href="/eliminar-cuenta">pedir que eliminemos tu cuenta</Link> cuando quieras. Para dejar de recibir ofertas, escríbenos.</> },
  { icon: "adult", title: "Menores de edad", text: "Winkel es para mayores de 18 años. No guardamos a sabiendas datos de menores." },
];

function Section({ id, title, intro, cards, small = false }: { id: string; title: string; intro?: string; cards: Card[]; small?: boolean }) {
  return (
    <section id={id} className="privacy-section">
      <h2>{title}</h2>
      {intro && <p className="privacy-intro">{intro}</p>}
      <ul className={small ? "privacy-cards is-small" : "privacy-cards"}>
        {cards.map((card) => (
          <li key={card.title}>
            <span className="privacy-icon" aria-hidden="true"><svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={icons[card.icon]} /></svg></span>
            <div><h3>{card.title}</h3><p>{card.text}</p></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

export default function Page() {
  return (
    <main className="privacy">
      <header className="privacy-hero">
        <div>
          <Link href="/"><Image src="/winkel-logo-blanco.svg" alt="Winkel, volver a la tienda" width={170} height={66} priority /></Link>
          <h1>Política de <em>privacidad</em></h1>
          <p>Tus datos son tuyos. Aquí te explicamos, claro y por partes, qué guardamos y para qué.</p>
          <small>Vigente desde el 2 de enero de 2027, para www.winkel.com.do y la aplicación Winkel.</small>
        </div>
        <Image className="privacy-winky" src="/winky/saluda.webp" alt="Winky saludando" width={710} height={900} sizes="(max-width: 700px) 46vw, 320px" priority />
      </header>

      <nav className="privacy-nav" aria-label="Partes de la política">
        <a href="#datos">Qué guardamos</a><a href="#uso">Para qué</a><a href="#compartir">Con quién</a><a href="#derechos">Tus derechos</a><a href="#contacto">Contacto</a>
      </nav>

      <p className="privacy-promise"><strong>No vendemos tus datos</strong> ni mostramos publicidad de otras empresas.</p>

      <Section id="datos" title="Qué datos guardamos" cards={kept} />
      <Section id="uso" title="Para qué los usamos" cards={uses} />
      <Section id="compartir" title="Con quién se comparten" intro="Solo con quienes nos ayudan a que Winkel funcione, y únicamente lo que cada uno necesita." cards={shared} small />
      <Section id="derechos" title="Tiempo, seguridad y tus derechos" cards={more} />

      <section id="contacto" className="privacy-contact">
        <h2>¿Tienes alguna duda?</h2>
        <p>Escríbenos y te respondemos. Si esta política cambia, lo publicaremos aquí con su fecha.</p>
        <div>
          {whatsapp && <a className="is-main" href={`https://wa.me/${whatsapp}`}>Escribir por WhatsApp</a>}
          <Link href="/">Volver a la tienda</Link>
        </div>
      </section>
    </main>
  );
}
