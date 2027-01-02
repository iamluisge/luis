/** Solo en el servidor. Guía: help.whaticket.com, "API de Whaticket". */
export type WhatsAppMessage = { phone: string; name: string; body: string; variables: string[]; /** Foto ya subida con "uploadPhoto". */ photo?: string };
export type SendFailure = "not_configured" | "no_answer" | "unauthorized" | "rejected" | "no_credits";

/** Solo para la conexión oficial de WhatsApp: las plantillas aprobadas por Meta y la variable de Vercel con el identificador de cada una. Los textos: docs/plantillas-whatsapp.md. */
const templates = {
  location: "WHATICKET_TEMPLATE_LOCATION",
  order: "WHATICKET_TEMPLATE_ORDER",
  due: "WHATICKET_TEMPLATE_DUE",
  route: "WHATICKET_TEMPLATE_ROUTE",
  inactive: "WHATICKET_TEMPLATE_INACTIVE",
  problem: "WHATICKET_TEMPLATE_PROBLEM",
  stock: "WHATICKET_TEMPLATE_STOCK",
  price: "WHATICKET_TEMPLATE_PRICE",
  system: "WHATICKET_TEMPLATE_SYSTEM",
  winBack: "WHATICKET_TEMPLATE_WINBACK",
  code: "WHATICKET_TEMPLATE_CODE",
  cancelled: "WHATICKET_TEMPLATE_CANCELLED",
  reactivated: "WHATICKET_TEMPLATE_REACTIVATED",
  strike: "WHATICKET_TEMPLATE_STRIKE",
  catalog: "WHATICKET_TEMPLATE_CATALOG",
  unconfirmed: "WHATICKET_TEMPLATE_UNCONFIRMED",
} as const;
export type WhatsAppTemplate = keyof typeof templates;

/** Lo que se le dice a quien pulsó el botón cuando el envío falla. */
export const sendFailures: Record<SendFailure, { message: string; status: number }> = {
  not_configured: { message: "Falta conectar WhaTicket. Mientras tanto, usa el botón de WhatsApp de cada cliente.", status: 503 },
  no_answer: { message: "WhaTicket no respondió. Mira en WhaTicket si los mensajes salieron antes de intentarlo otra vez.", status: 504 },
  unauthorized: { message: "WhaTicket no aceptó el token. Revisa el token y sus permisos de Campañas.", status: 502 },
  rejected: { message: "WhaTicket rechazó el envío. Revisa la conexión, los créditos y la plantilla.", status: 502 },
  no_credits: { message: "WhaTicket no tiene créditos: aceptó el mensaje, pero no lo entrega hasta que recargues en Campañas > Añadir créditos de campaña.", status: 402 },
};

export const hasWhaticket = () => Boolean(process.env.WHATICKET_TOKEN && process.env.WHATICKET_CONNECTION_ID);

let flow: { at: number; on: Promise<boolean> } | null = null;
/** Si Winky está contestando por WhatsApp. El flujo de WhaTicket es lo que le avisa de cada mensaje; se mira cada 10 minutos. */
export function winkyFlowIsOn() {
  if (!process.env.WHATICKET_TOKEN) return Promise.resolve(false);
  if (!flow || Date.now() - flow.at > 600_000) {
    flow = { at: Date.now(), on: fetch("https://api.whaticket.com/api/v1/workflows", { headers: { Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` }, signal: AbortSignal.timeout(4000), cache: "no-store" })
      .then(async (response) => {
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        const { workflows } = await response.json() as { workflows: { name: string; status: string }[] };
        return workflows.some(({ name, status }) => name.startsWith("Winky") && status === "active");
      })
      .catch((cause) => { console.error("No se pudo saber si Winky está encendido en WhatsApp.", cause); return false; }) };
  }
  return flow.on;
}

/** Sube una foto (o un video, con más tiempo) y devuelve su clave, para mandarla con un mensaje. */
export async function uploadPhoto(photo: ArrayBuffer, name: string, type = "image/png", timeout = 10_000) {
  const form = new FormData();
  form.append("media", new Blob([photo], { type }), name);
  const response = await fetch("https://api.whaticket.com/api/v1/medias", {
    method: "POST", headers: { Authorization: `Bearer ${process.env.WHATICKET_TOKEN}` }, signal: AbortSignal.timeout(timeout), body: form,
  });
  if (!response.ok) throw new Error(`WhaTicket no aceptó la foto: HTTP ${response.status}`);
  const { mediaKey } = await response.json() as { mediaKey?: string };
  if (!mediaKey) throw new Error("WhaTicket no devolvió la clave de la foto.");
  return mediaKey;
}

/**
 * Con la conexión por código QR se envía "body". Con la oficial hace falta una plantilla aprobada, y entonces
 * cuentan "variables": {{1}}, {{2}}… en orden, sin saltos de línea. Si falta, WhaTicket rechaza el envío.
 */
export async function sendWhatsApp(messages: WhatsAppMessage[], options: { campaign: string; template: WhatsAppTemplate; urgent?: boolean; /** Otro número conectado en WhaTicket, en lugar del de la tienda. */ connectionId?: string; /** Va a quien no ha escrito hoy: sin créditos no llega, y eso cuenta como fallo. */ needsCredits?: boolean; /** Otra foto detrás de un mensaje que ya salió: sin la foto no se manda, y no cabe en una plantilla. */ extraPhoto?: boolean }): Promise<SendFailure | null> {
  const key = process.env.WHATICKET_TOKEN;
  const connectionId = options.connectionId || process.env.WHATICKET_CONNECTION_ID;
  if (!key || !connectionId) return "not_configured";
  const templateId = process.env[templates[options.template]];
  if (templateId && options.extraPhoto) return "rejected";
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
        ...(templateId ? { templateId } : {}),
        messages: messages.map(({ phone, name, body, variables, photo }) => ({
          number: `1${phone}`,
          name,
          ...(templateId ? { variables: variables.map((value, index) => ({ name: `{{${index + 1}}}`, value: value.replace(/\s+/g, " ").trim() })) } : { body, ...(photo ? { mediaKey: photo, mediaType: "image" } : {}) }),
        })),
      }),
    });
  } catch (cause) {
    console.error("WhaTicket no respondió.", cause);
    return "no_answer";
  }
  if (response.ok) {
    // Contesta 200 aunque no queden créditos. A quien escribió en las últimas 24 horas le llega igual, y por eso no siempre es un fallo.
    const answer = await response.json().catch(() => null) as { message?: string } | null;
    if (!/\b0 credits\b/i.test(answer?.message ?? "")) return null;
    if (options.template !== "system") await (await import("@/lib/whaticket-credit")).warnNoCredits();
    return options.needsCredits ? "no_credits" : null;
  }
  // El detalle puede traer teléfonos: solo se guarda el código.
  console.error(`WhaTicket HTTP ${response.status}`);
  // Un 400 o 422 no envió nada: puede ser la foto, así que se intenta solo con el texto y su enlace.
  if (!options.extraPhoto && (response.status === 400 || response.status === 422) && messages.some((message) => message.photo)) {
    return sendWhatsApp(messages.map((message) => ({ ...message, photo: undefined })), options);
  }
  return response.status === 401 || response.status === 403 ? "unauthorized" : "rejected";
}
