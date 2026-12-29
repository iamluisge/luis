/** El mensaje que el cliente envía a la tienda para confirmar su WhatsApp. Winky lo reconoce y no lo contesta como un pedido. */
export const phoneCheckText = (code: string) => `Hola, Winkel 👋 Confirmo mi WhatsApp para mi cuenta. Mi código es ${code}`;
export const isPhoneCheck = (text: string) => /confirmo mi whatsapp[\s\S]*\b\d{6}\b/i.test(text);
export const hasCode = (text: string, code: string) => new RegExp(`(^|\\D)${code}(\\D|$)`).test(text);
