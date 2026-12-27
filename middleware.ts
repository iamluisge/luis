import { NextResponse, type NextRequest } from "next/server";

/** La página solo se ve en estos países. Vercel dice de dónde viene cada visita. */
const countries = ["DO", "HT"];
/** Google y los que arman la vista previa de un enlace leen la página desde otros países: sin ellos, Winkel sale de los buscadores. */
const readers = /googlebot|google-inspectiontool|bingbot|facebookexternalhit|facebot|whatsapp|twitterbot|telegrambot/i;

const page = `<!DOCTYPE html><html lang="es"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><meta name="robots" content="noindex"><title>Winkel</title>
<style>body{min-height:100vh;margin:0;display:grid;place-items:center;background:radial-gradient(110% 120% at 100% 0,#a30d22,transparent 68%),#0b0b0c;color:#fff;font-family:"DM Sans",system-ui,sans-serif;text-align:center}main{max-width:520px;padding:32px 24px}img{width:min(260px,70vw)}h1{margin:28px 0 10px;font-size:26px;line-height:1.25}p{margin:10px 0;color:#ffffffc7;font-size:16px;line-height:1.5}</style></head>
<body><main><img src="/winkel-logo-blanco.svg" alt="Winkel"><h1>Winkel solo está disponible en República Dominicana y Haití.</h1><p lang="ht">Winkel disponib sèlman nan Repiblik Dominikèn ak Ayiti.</p><p lang="en">Winkel is only available in the Dominican Republic and Haiti.</p></main></body></html>`;

export function middleware(request: NextRequest) {
  const country = request.headers.get("x-vercel-ip-country");
  // Sin país no hay cómo saberlo, y en la computadora de trabajo nunca viene.
  if (!country || countries.includes(country) || readers.test(request.headers.get("user-agent") ?? "")) return NextResponse.next();
  return new NextResponse(page, { status: 451, headers: { "Content-Type": "text/html; charset=utf-8", "Cache-Control": "private, no-store" } });
}

export const config = {
  // Quedan fuera los archivos, /api (lo llaman WhaTicket y los avisos automáticos, desde otros países) y los enlaces
  // personales que se mandan por WhatsApp: la propia tienda los comprueba desde sus servidores antes de enviarlos.
  matcher: ["/((?!api/|_next/|prefactura/|confirmar/|ubicacion/|.*\\.[a-z0-9]+$).*)"],
};
