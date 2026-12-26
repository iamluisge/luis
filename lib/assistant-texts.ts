import type { Language } from "@/lib/i18n";

/** Con lo que empieza cada conversación en creol. El saludo en español se cambia en Configuración > Winky. */
export const creoleGreeting = "Bonjou 🤗\n\nSe Winky, asistan dijital Winkel la, k ap ede w 🏬";

type DataField = "Nombre" | "Apellido" | "Provincia" | "Municipio" | "Sector" | "Dirección";
export const dataFields: DataField[] = ["Nombre", "Apellido", "Provincia", "Municipio", "Sector", "Dirección"];
const list = (lines: string[]) => lines.map((line) => `• ${line}`).join("\n");

/** Encabeza cada mensaje: el cliente siempre sabe que no le escribe una persona. */
export const signature = "🤖 *Winky*";

const es = {
  offerPerson: "Si prefiere hablar con una persona, escriba «representante».",
  person: "Con gusto. Una representante le atenderá por aquí en cuanto esté disponible.\n\nSi quiere volver a hablar conmigo, escriba «Winky».",
  back: "¡Aquí estoy! Mándeme la foto del artículo que le interesa y la cantidad, y se lo aparto.",
  several: "En su foto veo varios artículos. Mándeme una foto de cada uno que le interese y se lo aparto.",
  missing: "No encontré ese artículo en nuestra tienda.",
  similar: (names: string[]) => names.length === 1 ? `Tenemos este parecido: ${names[0]}. ¿Le interesa? Dígame cuántas unidades y se lo aparto.` : `Tenemos estos parecidos:\n${list(names)}\n\n¿Le interesa alguno? Dígame cuál y cuántas unidades, y se lo aparto.`,
  cancelled: "Está bien, no le aparto nada. Si le gusta otro artículo, mándeme su foto.",
  soldOut: (name: string) => `${name} está agotado ahora mismo.`,
  unclear: "Una representante le ayudará a completar su apartado.",
  howMany: (name: string) => `¿Cuántas unidades de ${name} le aparto?`,
  soldOutOption: (name: string, options: string) => `${name} está agotado. Tenemos: ${options}. ¿Cuál quiere y cuántas unidades?`,
  whichOne: (name: string, options: string) => `¿Cuál quiere de ${name}? Tenemos: ${options}.`,
  whichAndHowMany: (name: string, options: string) => `Tenemos ${name} en: ${options}. ¿Cuál quiere y cuántas unidades?`,
  limitReached: (name: string) => `Ya llegó al máximo por pedido de ${name}. Si necesita más, una representante le ayudará.`,
  onlyLeft: (name: string, left: number) => `De ${name} solo ${left === 1 ? "queda 1" : `quedan ${left}`}. ¿Cuántas le aparto?`,
  upTo: (name: string, left: number) => `De ${name} puedo apartarle hasta ${left} más. ¿Cuántas quiere?`,
  reserved: (lines: { quantity: number; name: string; price: string }[]) => `✅ Le aparté:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} a ${price}`))}`,
  order: ({ number, units, total, shipping, link }: { number: number; units: number; total: string; shipping: string | null; link: string }) =>
    `Su apartado N.º ${number} lleva ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}${shipping ? ` con el envío de ${shipping}` : ""}.\n\nSi quiere algo más, mándeme su foto. Si ya terminó, revíselo y confírmelo aquí: ${link}`,
  askData: (isNew: boolean, fields: DataField[]) =>
    `Para hacerle el apartado necesitamos ${isNew ? "registrarle" : "completar sus datos"}. Por favor, envíenos:\n${list(fields.map((field) => field === "Dirección" ? "Dirección (calle, número y alguna referencia)" : field))}\n\nCuando los envíe, una representante le atenderá por aquí.`,
};

const creoleFields: Record<DataField, string> = { Nombre: "Non", Apellido: "Siyati", Provincia: "Pwovens", Municipio: "Minisipalite", Sector: "Sektè", Dirección: "Adrès (lari, nimewo ak yon referans)" };
const ht: typeof es = {
  offerPerson: "Si ou pito pale ak yon moun, ekri «reprezantan».",
  person: "Avèk plezi. Yon reprezantan ap ede ou isit la depi li disponib.\n\nSi ou vle pale avè m ankò, ekri «Winky».",
  back: "Men mwen! Voye foto atik ou vle a ak kantite a, epi m ap rezève l pou ou.",
  several: "Mwen wè plizyè atik nan foto ou a. Voye yon foto pou chak atik ou vle, m ap rezève yo pou ou.",
  missing: "Mwen pa jwenn atik sa a nan magazen nou an.",
  similar: (names) => names.length === 1 ? `Nou gen yon lòt ki sanble ak li: ${names[0]}. Èske li enterese ou? Di m konbyen ou vle, m ap rezève l pou ou.` : `Nou gen lòt ki sanble ak li:\n${list(names)}\n\nÈske gen youn ki enterese ou? Di m kiyès ak konbyen ou vle, m ap rezève l pou ou.`,
  cancelled: "Dakò, mwen p ap rezève anyen. Si ou renmen yon lòt atik, voye foto li ban mwen.",
  soldOut: (name) => `${name} fini pou kounye a.`,
  unclear: "Yon reprezantan ap ede ou fini rezèvasyon ou.",
  howMany: (name) => `Konbyen ${name} ou vle mwen rezève pou ou?`,
  soldOutOption: (name, options) => `${name} fini. Nou genyen: ${options}. Kiyès ou vle epi konbyen?`,
  whichOne: (name, options) => `Kiyès nan ${name} ou vle? Nou genyen: ${options}.`,
  whichAndHowMany: (name, options) => `Nou gen ${name} nan: ${options}. Kiyès ou vle epi konbyen?`,
  limitReached: (name) => `Ou rive nan maksimòm pou yon kòmand pou ${name}. Si ou bezwen plis, yon reprezantan ap ede ou.`,
  onlyLeft: (name, left) => `Pou ${name}, se ${left} sèlman ki rete. Konbyen ou vle mwen rezève pou ou?`,
  upTo: (name, left) => `Pou ${name}, mwen ka rezève jiska ${left} anplis pou ou. Konbyen ou vle?`,
  reserved: (lines) => `✅ Mwen rezève pou ou:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} pou ${price} chak`))}`,
  order: ({ number, units, total, shipping, link }) =>
    `Rezèvasyon ou Nº ${number} gen ${units} atik, pou ${total}${shipping ? ` ak livrezon ${shipping} ladan l` : ""}.\n\nSi ou vle lòt bagay, voye foto li ban mwen. Si ou fini, verifye l epi konfime l isit la: ${link}`,
  askData: (isNew, fields) =>
    `Pou nou ka fè rezèvasyon an, nou bezwen ${isNew ? "anrejistre ou" : "konplete enfòmasyon ou yo"}. Tanpri, voye pou nou:\n${list(fields.map((field) => creoleFields[field]))}\n\nLè ou voye yo, yon reprezantan ap ede ou isit la.`,
};

export const assistantTexts = (language: Language) => language === "ht" ? ht : es;
export type { DataField };
