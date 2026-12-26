/** Solo en el servidor. Guía: help.whaticket.com, "API de Whaticket". */
export type WhatsAppMessage = { phone: string; name: string; variables: string[] };
export type SendFailure = "not_configured" | "no_template" | "no_answer" | "unauthorized" | "rejected";

/** Las plantillas aprobadas por Meta y la variable de Vercel con el identificador de cada una. Los textos: docs/plantillas-whatsapp.md. */
const templates = {
  location: "WHATICKET_TEMPLATE_LOCATION",
  order: "WHATICKET_TEMPLATE_ORDER",
  due: "WHATICKET_TEMPLATE_DUE",
  route: "WHATICKET_TEMPLATE_ROUTE",
  inactive: "WHATICKET_TEMPLATE_INACTIVE",
  problem: "WHATICKET_TEMPLATE_PROBLEM",
} as const;
export type WhatsAppTemplate = keyof typeof templates;

/** Lo que se le dice a quien pulsó el botón cuando el envío falla. */
export const sendFailures: Record<SendFailure, { message: string; status: number }> = {
  not_configured: { message: "Falta conectar WhaTicket. Mientras tanto, usa el botón de WhatsApp de cada cliente.", status: 503 },
  no_template: { message: "Falta la plantilla de WhatsApp para este mensaje. No se envió nada. Mientras tanto, usa el botón de WhatsApp de cada cliente.", status: 503 },
  no_answer: { message: "WhaTicket no respondió. Mira en WhaTicket si los mensajes salieron antes de intentarlo otra vez.", status: 504 },
  unauthorized: { message: "WhaTicket no aceptó el token. Revisa el token y sus permisos de Campañas.", status: 502 },
  rejected: { message: "WhaTicket rechazó el envío. Revisa la conexión, los créditos y la plantilla.", status: 502 },
};

export const hasWhaticket = () => Boolean(process.env.WHATICKET_TOKEN && process.env.WHATICKET_CONNECTION_ID);

/**
 * La conexión es la oficial de WhatsApp: Meta solo deja escribir primero con una plantilla aprobada.
 * Sin ella no se envía nada, para no dar por avisado a un cliente que no recibió el mensaje.
 * "variables" son {{1}}, {{2}}… en orden; Meta no acepta en ellas saltos de línea ni espacios seguidos.
 */
export async function sendWhatsApp(messages: WhatsAppMessage[], options: { campaign: string; template: WhatsAppTemplate; urgent?: boolean }): Promise<SendFailure | null> {
  const key = process.env.WHATICKET_TOKEN;
  const connectionId = process.env.WHATICKET_CONNECTION_ID;
  if (!key || !connectionId) return "not_configured";
  const templateId = process.env[templates[options.template]];
  if (!templateId) {
    console.warn(`Falta ${templates[options.template]}: no se envió el WhatsApp.`);
    return "no_template";
  }
  let response: Response;
  try {
    response = await fetch("https://api.whaticket.com/api/v1/messages", {
      method: "POST",
      headers: { Authorization: `Bearer ${key}`, "Content-Type": "application/json" },
      signal: AbortSignal.timeout(20_000),
      body: JSON.stringify({
        connectionId,
        campaignName: options.campaign,
        ...(options.urgent ? { fastMode: true } : {}),
        templateId,
        messages: messages.map(({ phone, name, variables }) => ({
          number: `1${phone}`,
          name,
          variables: variables.map((value, index) => ({ name: `{{${index + 1}}}`, value: value.replace(/\s+/g, " ").trim() })),
        })),
      }),
    });
  } catch (cause) {
    console.error("WhaTicket no respondió.", cause);
    return "no_answer";
  }
  if (response.ok) return null;
  // El detalle puede traer teléfonos: solo se guarda el código.
  console.error(`WhaTicket HTTP ${response.status}`);
  return response.status === 401 || response.status === 403 ? "unauthorized" : "rejected";
}
