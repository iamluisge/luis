import type { Language } from "@/lib/i18n";

/** Con lo que empieza cada conversación en creol. El saludo en español se cambia en Configuración > Winky. */
export const creoleGreeting = "Bonjou 🤗\n\nSe Winky, asistan dijital Winkel la, k ap ede w 🏬";

type DataField = "Nombre" | "Apellido" | "Provincia" | "Municipio" | "Sector" | "Dirección";
export const dataFields: DataField[] = ["Nombre", "Apellido", "Provincia", "Municipio", "Sector", "Dirección"];
const list = (lines: string[]) => lines.map((line) => `• ${line}`).join("\n");

/** Encabeza cada mensaje: el cliente siempre sabe que no le escribe una persona. */
export const signature = "🤖 *Winky*";

type OrderFigures = { number: number; units: number; total: string; shipping: string | null };

const es = {
  offerPerson: "Si prefiere hablar con una persona, escriba «representante».",
  person: "¡Entendido! Le paso con una representante de carne y hueso 🙋‍♀️. Le atenderá por aquí en cuanto esté disponible.\n\nSi me extraña, escriba «Winky» y vuelvo corriendo 🏃",
  back: ["¡Aquí estoy, presente y peinado! 😎 Mándeme la foto del artículo que le interesa y la cantidad, y se lo aparto.", "¡Llegó Winky, que no cunda el pánico! 🦸 Mándeme la foto de lo que le gustó y cuántas unidades, y se lo aparto.", "¿Me llamó? ¡Vine volando! 🚀 Mándeme la foto del artículo y la cantidad, que yo me encargo de apartárselo."],
  greet: "¡Hola, hola! 🤗 Qué alegría verle por aquí.",
  help: "¿En qué le ayudo? Si algo le robó el corazón 😍, mándeme su foto y la cantidad, y se lo aparto.",
  answerLater: "Esa pregunta me queda grande 😅. Una representante se la contesta por aquí en cuanto esté disponible.",
  registering: "¡Aquí estoy! 🙌 Para apartarle, una representante tiene que terminar de registrarle. Ya le avisé y le atenderá por aquí.",
  several: "¡Ahí hay de todo, como en botica! 😄 Mándeme una foto de cada artículo que le interese y se lo aparto.",
  missing: "Este lo busqué hasta debajo de la mesa 🔎 y no lo tenemos en nuestra tienda.",
  similar: (name: string, many: boolean) => `Pero no se me ponga triste, que tenemos uno parecido: ${name} 😉. ${many ? "Le mando las fotos de los que hay disponibles. Déjeme saber si le interesa alguno" : "Déjeme saber si le interesa"} y cuántas unidades, y se lo aparto.`,
  also: (options: string) => `También hay: ${options}.`,
  cancelled: "¡Todo tranquilo! No le aparto nada 👌. Si otro artículo le hace ojitos, mándeme su foto.",
  soldOut: (name: string) => `¡Ay! ${name} voló y está agotado ahora mismo 🥲.`,
  willNotify: "Ya lo anoté en su lista de espera: cuando vuelva, le escribo por aquí para ver si se lo aparto.",
  returned: (name: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez. ¿Se lo aparto? Dígame cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  returnedOptions: (name: string, options: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez${options && ` en: ${options}`}. ¿Se lo aparto? Dígame cuál y cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  unclear: "Se me enredaron los cables 🙈 y no entendí la cantidad. Dígame el número, por ejemplo «2», y se lo aparto. O escriba «representante» y le paso con una persona.",
  howMany: (name: string) => `¡Buen gusto! 😍 ¿Cuántas unidades de ${name} le aparto?`,
  meanwhile: "Mientras tanto, mire estos que sí hay disponibles 👀. Déjeme saber si le interesa alguno y cuántas unidades.",
  whichOne: (name: string) => `¿Cuál quiere de ${name}? Le mando las fotos de los que hay disponibles.`,
  whichAndHowMany: (name: string) => `Tenemos ${name}. Le mando las fotos de los que hay disponibles. ¿Cuál quiere y cuántas unidades?`,
  limitReached: (name: string) => `Ya llegó al máximo por pedido de ${name}. Si necesita más, una representante le ayudará.`,
  onlyLeft: (name: string, left: number) => `De ${name} solo ${left === 1 ? "queda 1" : `quedan ${left}`}. ¿Cuántas le aparto?`,
  upTo: (name: string, left: number) => `De ${name} puedo apartarle hasta ${left} más. ¿Cuántas quiere?`,
  reserved: (lines: { quantity: number; name: string; price: string }[]) => `✅ ¡Hecho! 🎉 Le aparté:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} a ${price}`))}`,
  order: ({ number, units, total, shipping }: OrderFigures) => `Su apartado N.º ${number} lleva ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}${shipping ? ` con el envío de ${shipping}` : ""}.`,
  more: "Si quiere algo más, mándeme su foto, que yo no me canso 🤖. Si ya terminó con su apartado, dígamelo.",
  saved: ({ number, units, total }: OrderFigures, until: string | null) =>
    `Listo, su apartado N.º ${number} queda guardado: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.${until ? ` Guardamos los apartados por 9 días: el suyo, hasta el ${until}.` : ""}\n\nSi quiere agregar algo más, mándeme su foto. Cuando quiera finalizar su pedido para que se lo enviemos, dígamelo.`,
  finalize: ({ number, units, total }: OrderFigures, link: string) =>
    `Esta es la factura de su apartado N.º ${number}: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.\n\nRevise que todo esté en orden y finalice su pedido aquí: ${link}\n\nAl confirmar, ahí mismo podrá enviarnos la ubicación donde lo va a recibir.`,
  change: "Eso se lo arregla una representante. Ya le avisé para que le ayude con el cambio en su apartado 👍.",
  askData: (isNew: boolean, fields: DataField[]) =>
    `Para hacerle el apartado necesitamos ${isNew ? "registrarle" : "completar sus datos"}. Por favor, envíenos:\n${list(fields.map((field) => field === "Dirección" ? "Dirección (calle, número y alguna referencia)" : field))}\n\nCuando los envíe, una representante le atenderá por aquí.`,
};

const creoleFields: Record<DataField, string> = { Nombre: "Non", Apellido: "Siyati", Provincia: "Pwovens", Municipio: "Minisipalite", Sector: "Sektè", Dirección: "Adrès (lari, nimewo ak yon referans)" };
const ht: typeof es = {
  offerPerson: "Si ou pito pale ak yon moun, ekri «reprezantan».",
  person: "Dakò! M ap pase ou bay yon reprezantan 🙋‍♀️. L ap ede ou isit la depi li disponib.\n\nSi ou sonje m, ekri «Winky», m ap tounen kouri 🏃",
  back: ["Men mwen! 😎 Voye foto atik ou vle a ak kantite a, epi m ap rezève l pou ou."],
  greet: "Bonjou, bonjou! 🤗 Mwen kontan wè ou.",
  help: "Kijan m ka ede ou? Si gen yon atik ou renmen 😍, voye foto li ak kantite a, m ap rezève l pou ou.",
  answerLater: "Yon reprezantan ap reponn kesyon sa a isit la depi li disponib.",
  registering: "Men mwen! Pou m ka rezève pou ou, yon reprezantan dwe fini anrejistre ou. Mwen deja avize l, l ap ede ou isit la.",
  several: "Mwen wè plizyè atik nan foto ou a. Voye yon foto pou chak atik ou vle, m ap rezève yo pou ou.",
  missing: "Mwen chèche tout kote 🔎, nou pa gen atik sa a nan magazen nou an.",
  similar: (name, many) => `Nou gen youn ki sanble ak li: ${name}. ${many ? "M ap voye foto sa ki disponib yo. Di m si gen youn ki enterese ou" : "Di m si li enterese ou"} ak konbyen ou vle, m ap rezève l pou ou.`,
  also: (options) => `Genyen tou: ${options}.`,
  cancelled: "Dakò, mwen p ap rezève anyen. Si ou renmen yon lòt atik, voye foto li ban mwen.",
  soldOut: (name) => `Ay! ${name} fini pou kounye a 🥲.`,
  willNotify: "Mwen mete l sou lis datant ou: lè li disponib ankò, m ap ekri ou isit la pou m wè si ou vle m rezève l pou ou.",
  returned: (name, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò. Èske ou vle m rezève l pou ou? Di m konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  returnedOptions: (name, options, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò${options && ` nan: ${options}`}. Èske ou vle m rezève l pou ou? Di m kiyès ak konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  unclear: "Mwen pa byen konprann kantite a 🙈. Di m nimewo a, pa egzanp «2», m ap rezève l pou ou. Oswa ekri «reprezantan» pou ou pale ak yon moun.",
  howMany: (name) => `Konbyen ${name} ou vle mwen rezève pou ou?`,
  meanwhile: "Pandan w ap tann, m ap voye sa ki disponib yo. Di m si gen youn ki enterese ou ak konbyen ou vle.",
  whichOne: (name) => `Kiyès nan ${name} ou vle? M ap voye foto sa ki disponib yo.`,
  whichAndHowMany: (name) => `Nou gen ${name}. M ap voye foto sa ki disponib yo. Kiyès ou vle epi konbyen?`,
  limitReached: (name) => `Ou rive nan maksimòm pou yon kòmand pou ${name}. Si ou bezwen plis, yon reprezantan ap ede ou.`,
  onlyLeft: (name, left) => `Pou ${name}, se ${left} sèlman ki rete. Konbyen ou vle mwen rezève pou ou?`,
  upTo: (name, left) => `Pou ${name}, mwen ka rezève jiska ${left} anplis pou ou. Konbyen ou vle?`,
  reserved: (lines) => `✅ Mwen rezève pou ou:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} pou ${price} chak`))}`,
  order: ({ number, units, total, shipping }) => `Rezèvasyon ou Nº ${number} gen ${units} atik, pou ${total}${shipping ? ` ak livrezon ${shipping} ladan l` : ""}.`,
  more: "Si ou vle lòt bagay, voye foto li ban mwen. Si ou fini ak rezèvasyon ou, di m sa.",
  saved: ({ number, units, total }, until) =>
    `Dakò, rezèvasyon ou Nº ${number} anrejistre: ${units} atik, pou ${total}.${until ? ` Nou kenbe rezèvasyon yo pandan 9 jou: pa ou a, jiska ${until}.` : ""}\n\nSi ou vle ajoute lòt bagay, voye foto li ban mwen. Lè ou vle finalize kòmand ou pou nou voye l ba ou, di m sa.`,
  finalize: ({ number, units, total }, link) =>
    `Men fakti rezèvasyon ou Nº ${number}: ${units} atik, pou ${total}.\n\nVerifye si tout bagay an lòd epi finalize kòmand ou isit la: ${link}\n\nLè ou konfime, w ap ka voye pou nou menm kote a adrès kote ou pral resevwa l.`,
  change: "Yon reprezantan ap ede ou ak chanjman nan rezèvasyon ou.",
  askData: (isNew, fields) =>
    `Pou nou ka fè rezèvasyon an, nou bezwen ${isNew ? "anrejistre ou" : "konplete enfòmasyon ou yo"}. Tanpri, voye pou nou:\n${list(fields.map((field) => creoleFields[field]))}\n\nLè ou voye yo, yon reprezantan ap ede ou isit la.`,
};

export const assistantTexts = (language: Language) => language === "ht" ? ht : es;
export type { DataField };
