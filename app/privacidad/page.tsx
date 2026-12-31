import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";

export const metadata: Metadata = { title: "Política de privacidad" };
const whatsapp = process.env.NEXT_PUBLIC_WHATSAPP_NUMBER?.replace(/\D/g, "");

export default function Page() {
  return (
    <main className="legal-page">
      <Link href="/"><Image src="/winkel-logo.svg" alt="Winkel" width={180} height={70} priority /></Link>
      <h1>Política de privacidad</h1>
      <p>Vigente desde el 30 de diciembre de 2026. Vale para la página www.winkel.com.do y para la aplicación Winkel.</p>

      <h2>Qué datos guardamos</h2>
      <ul>
        <li><strong>Tu cuenta:</strong> nombre, apellido, teléfono, correo, usuario y dirección de entrega. La contraseña se guarda cifrada y nadie en Winkel puede verla.</li>
        <li><strong>Tus compras:</strong> pedidos, facturas, pagos, comprobantes que subes, devoluciones, saldo a favor, Winky puntos y opiniones con sus fotos.</li>
        <li><strong>Tu ubicación:</strong> solo si tú la compartes para la entrega. No te seguimos ni la leemos cuando no usas la aplicación.</li>
        <li><strong>Lo que nos escribes:</strong> mensajes de WhatsApp y de la página, reportes de problemas y las fotos que mandas para buscar un artículo.</li>
        <li><strong>Datos técnicos:</strong> tipo de equipo y navegador cuando reportas un problema, y la dirección de internet, que usamos para la seguridad y para saber desde qué país nos visitas.</li>
      </ul>
      <p>La cámara se usa solo cuando tú la abres. Si activas la entrada con tu rostro, las medidas de tu rostro se quedan en tu equipo y no nos llegan. El micrófono solo lo usa la administración para dictar: OpenAI convierte la voz en texto y no guardamos la grabación.</p>

      <h2>Para qué los usamos</h2>
      <p>Para abrir tu cuenta, preparar y entregar tus pedidos, comprobar tus pagos, atenderte, avisarte de tus pedidos y de ofertas, y evitar fraudes. No vendemos tus datos ni mostramos publicidad de otras empresas.</p>

      <h2>Con quién se comparten</h2>
      <p>Solo con los servicios que hacen funcionar a Winkel, y únicamente lo que cada uno necesita:</p>
      <ul>
        <li>Supabase y Vercel: guardan los datos y mantienen la página.</li>
        <li>WhatsApp y WhaTicket: envían y reciben los mensajes.</li>
        <li>Resend: envía los correos.</li>
        <li>OpenAI: ayuda a Winky, nuestra asistente digital, a entender tus mensajes y tus fotos, y a contestarte.</li>
        <li>ElevenLabs: convierte en voz lo que dice Winky.</li>
        <li>OpenStreetMap y Photon: buscan direcciones y muestran el mapa.</li>
      </ul>
      <p>La persona que te entrega ve tu nombre, teléfono y dirección. También podemos entregar datos si una autoridad lo exige por ley. Algunos de estos servicios guardan la información fuera de República Dominicana.</p>

      <h2>El personal de Winkel</h2>
      <p>De nuestros empleados guardamos además su cédula, su asistencia, su actividad en el sistema, su sueldo y sus deudas con la tienda, su firma y, para marcar la entrada en la tienda, la foto y las medidas de su rostro. Eso se usa solo para el trabajo y se borra cuando se elimina su registro.</p>

      <h2>Cuánto tiempo</h2>
      <p>Mientras tengas tu cuenta. Si pides que la eliminemos, borramos tus datos personales. Las facturas y los pagos se conservan el tiempo que exige la ley, sin usarse para nada más.</p>

      <h2>Seguridad</h2>
      <p>Los datos viajan cifrados y solo puede verlos el personal que los necesita para su trabajo.</p>

      <h2>Tus derechos</h2>
      <p>Puedes ver y corregir tus datos en Mi cuenta, y <Link href="/eliminar-cuenta">pedir que eliminemos tu cuenta</Link> cuando quieras. Para dejar de recibir ofertas, escríbenos.</p>

      <h2>Menores de edad</h2>
      <p>Winkel es para mayores de 18 años. No guardamos a sabiendas datos de menores.</p>

      <h2>Contacto</h2>
      <p>{whatsapp ? <>Escríbenos por <a href={`https://wa.me/${whatsapp}`}>WhatsApp</a>. </> : "Escríbenos por WhatsApp. "}Si esta política cambia, lo publicaremos aquí con su fecha.</p>
    </main>
  );
}
