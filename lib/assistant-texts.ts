import type { Language } from "@/lib/i18n";

/** Con lo que empieza cada conversación en creol. El saludo en español se cambia en Configuración > Winky. */
export const creoleGreeting = "Bonjou 🤗\n\nSe Winky, asistan dijital Winkel la, k ap ede w 🏬";

type DataField = "Nombre" | "Apellido" | "Provincia" | "Municipio" | "Sector" | "Dirección";
export const dataFields: DataField[] = ["Nombre", "Apellido", "Provincia", "Municipio", "Sector", "Dirección"];
const spanishField = (field: DataField) => field === "Dirección" ? "Dirección (calle, número y alguna referencia)" : field;
const list = (lines: string[]) => lines.map((line) => `• ${line}`).join("\n");

/** Con esto se reconoce después, en cualquier idioma, qué se le preguntó ya para registrarlo. */
export const kindMark = "🛍️";
export const dataMark = "📋";
export const wholesaleMark = "📦";

/** Encabeza cada mensaje: el cliente siempre sabe que no le escribe una persona. */
export const signature = "🤖 *Winky*";

type OrderFigures = { number: number; units: number; total: string; shipping: string | null };

/** Cómo se distinguen las opciones de un artículo. */
export type OptionKind = "color" | "design" | "size";
const kindsText = (kinds: OptionKind[], names: Record<OptionKind, string>, or: string) => [...new Set(kinds)].map((kind) => names[kind]).join(or);
const esKinds = { color: "el color", design: "el diseño", size: "la talla" };
const htKinds = { color: "koulè a", design: "desen an", size: "gwosè a" };

const es = {
  offerPerson: "Si prefiere hablar con una persona, escriba «representante».",
  person: "¡Entendido! Le paso con una representante de carne y hueso 🙋‍♀️. Le atenderá por aquí en cuanto esté disponible.\n\nSi me extraña, escriba «Winky» y vuelvo corriendo 🏃",
  back: ["¡Aquí estoy, presente y peinada! 😎", "¡Llegó Winky, que no cunda el pánico! 🦸", "¿Me llamó? ¡Vine volando! 🚀"],
  greet: "¡Hola, hola! 🤗 Qué alegría verle por aquí.",
  help: [
    "¿En qué puedo servirle? 😊\n\nSi le interesa algún artículo, me lo puede mandar por aquí o decirme qué busca, y con mucho gusto le ayudo.",
    "Cuénteme, ¿en qué le puedo ayudar? 😊\n\nSi vio algo que le gustó, me lo puede enviar con toda confianza y se lo busco.",
    "¿Cómo le puedo servir? 😊\n\nEstoy para lo que necesite. Y si le interesa algún artículo, me lo puede mandar y le digo si lo tenemos.",
  ],
  answerLater: "Eso se lo contesta mejor una representante 🙋‍♀️. Ya le avisé y le atiende por aquí en cuanto esté disponible.",
  voice: "Las notas de voz todavía no las puedo oír 🙉. Escríbame lo que necesita, o mándeme la foto del artículo y la cantidad. Si lo prefiere, una representante la escuchará por aquí.",
  registering: "¡Aquí estoy! 🙌 Para apartarle, una representante tiene que terminar de registrarle. Ya le avisé y le atenderá por aquí.",
  /** Al instante, mientras se busca la respuesta. */
  oneMoment: ["¡Enseguida! 🏃‍♀️", "Un momentito 😊", "¡Aquí estoy! Déjeme ver 👀", "¡Claro! Deme un segundito ⏱️", "¡Recibido! 🙌", "Ya mismo le digo 😉"],
  lookingAtPhoto: ["¡Me llegó su foto! 📸 Déjeme verla bien 👀", "¡Ya la estoy viendo! 🔎", "¡Qué buena foto! 📸 Un segundito y le digo.", "¡Recibida! 📸 Déjeme buscarla."],
  retry: "¡Se me fue la señal un segundito! 📡 ¿Me lo repite, por favor?",
  tooMany: (count: number) => `¡Wao, cuántas fotos! 😅 Atendí las primeras ${count}. Mándeme otra vez las demás y seguimos.`,
  several: "¡Ahí hay de todo, como en botica! 😄 Mándeme una foto de cada artículo que le interese y se lo aparto.",
  unknownPhoto: "¡Me llegó su foto! 📸 Una representante la revisará por aquí. Si es de un artículo que quiere, mándeme una donde se vea bien de cerca y se lo busco.",
  missing: "Este lo busqué hasta debajo de la mesa 🔎 y no lo tenemos en nuestra tienda.",
  similar: (name: string, many: boolean) => `Pero no se me ponga triste, que tenemos uno parecido: ${name} 😉. ${many ? "Le mando las fotos de los que hay disponibles. Déjeme saber si le interesa alguno." : "Déjeme saber si le interesa y cuántas unidades, y se lo aparto."}`,
  also: (options: string) => `También hay: ${options}.`,
  how: (example: string, kind: OptionKind) => `Para apartárselo, escríbame ${esKinds[kind]} que le interesa y la cantidad. Por ejemplo: «${example}, 1 unidad» ✍️\n\nEl nombre sale debajo de cada foto. Si solo responde encima de la foto, no puedo ver cuál es.`,
  pickName: (kinds: OptionKind[], examples: string[], quantity: number, again: boolean) => again
    ? `Me falta saber cuál es 🙏. Escriba ${kindsText(kinds, esKinds, " o ")}, tal como sale debajo de la foto${quantity > 0 ? `, y le aparto ${quantity}` : ", y la cantidad"}. Por ejemplo: ${examples.map((name) => `«${name}${quantity > 0 ? "" : ", 1 unidad"}»`).join(" o ")}.`
    : `Así no puedo apartárselo 🙈: cuando me responde encima de una foto, no me sale cuál es.\n\nEscríbame ${kindsText(kinds, esKinds, " o ")} que le interesa${quantity > 0 ? `, y le aparto ${quantity}` : " y la cantidad"}. Por ejemplo: ${examples.map((name) => `«${name}${quantity > 0 ? "" : ", 1 unidad"}»`).join(" o ")}.`,
  found: [
    (name: string) => `¡Eso sí lo tenemos! 🎯 Mire lo que hay disponible${name && ` en ${name}`} 👇`,
    (name: string) => `¡Llegó al lugar correcto! 😎 Esto es lo que tengo disponible${name && ` en ${name}`} 👇`,
    (name: string) => `¡Déjeme abrirle la vitrina! 🛍️ Mire lo que hay disponible${name && ` en ${name}`} 👇`,
  ],
  next: ["¡Marchando otra tanda! 🏃 Mire estos 👇", "¡Y sigue la función! 🎬 Aquí van más 👇", "¡Hay más de donde salieron esos! 😄 Mire 👇"],
  availableIn: (options: string) => `Disponible en: ${options}`,
  pickListed: "Si alguno le hace ojitos 😍, escríbame su nombre y la cantidad, y se lo aparto.",
  // La pregunta termina siempre igual: así se sabe que un «sí» pide ver los siguientes.
  moreLeft: (left: number) => `Y todavía ${left === 1 ? "me queda 1" : `me quedan ${left}`} por enseñarle 👀. ¿Quiere ver más?`,
  noMore: "¡Perfecto! 👌 Si alguno de los que vio le gustó, escríbame su nombre y la cantidad. Y si anda buscando otra cosa, dígame cuál.",
  noneLeft: "Esos son todos los que tengo disponibles por ahora 😊. Si alguno le gustó, escríbame su nombre y la cantidad.",
  whichListed: "¡Me encanta la decisión! 😄 Dígame cuál de los que le enseñé: escríbame el nombre que sale debajo de la foto y cuántas unidades.",
  notFound: (name: string) => `Busqué${name ? ` ${name}` : ""} hasta en el último tramo 🔎 y ahora mismo no tenemos. Si tiene una foto, mándemela para buscarle algo parecido.`,
  insteadOf: (name: string) => `${name ? `De ${name}` : "De eso"} ahora mismo no tenemos 🙈, pero mire estos, que le pueden servir 👇`,
  sendAgain: "¡Claro que se lo busco! 🔎 Mándeme otra vez la foto de ese artículo y le enseño lo más parecido que tengamos.",
  cancelled: "¡Todo tranquilo! No le aparto nada 👌. Si otro artículo le hace ojitos, mándeme su foto.",
  soldOut: (name: string) => `¡Ay! ${name} voló y está agotado ahora mismo 🥲.`,
  willNotify: "Ya lo anoté en su lista de espera: cuando vuelva, le escribo por aquí para ver si se lo aparto.",
  returned: (name: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez. ¿Se lo aparto? Dígame cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  returnedOptions: (name: string, options: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez${options && ` en: ${options}`}. ¿Se lo aparto? Dígame cuál y cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  unclear: "Se me enredaron los cables 🙈 y no entendí la cantidad. Dígame el número, por ejemplo «2», y se lo aparto. O escriba «representante» y le paso con una persona.",
  howMany: (name: string) => `¡Buen gusto! 😍 ¿Cuántas unidades de ${name} le aparto?`,
  meanwhile: "Mientras tanto, mire estos que sí hay disponibles 👀. Déjeme saber si le interesa alguno.",
  whichOne: (name: string) => `¿Cuál quiere de ${name}? Le mando las fotos de los que hay disponibles.`,
  whichAndHowMany: (name: string) => `Tenemos ${name}. Le mando las fotos de los que hay disponibles. ¿Cuál quiere y cuántas unidades?`,
  limitReached: (name: string) => `Ya llegó al máximo por pedido de ${name}. Si necesita más, una representante le ayudará.`,
  onlyLeft: (name: string, left: number) => `De ${name} solo ${left === 1 ? "queda 1" : `quedan ${left}`}. ¿Cuántas le aparto?`,
  upTo: (name: string, left: number) => `De ${name} puedo apartarle hasta ${left} más. ¿Cuántas quiere?`,
  reserved: (lines: { quantity: number; name: string; price: string }[]) => `✅ ¡Hecho! 🎉 Le aparté:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} a ${price}`))}`,
  order: ({ number, units, total, shipping }: OrderFigures) => `Su apartado N.º ${number} lleva ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}${shipping ? ` con el envío de ${shipping}` : ""}.`,
  goesWith: [
    (name: string) => `🧩 Y para que ${name} no se sienta solo en su casa, mire lo que le combina perfecto:`,
    (name: string) => `💡 ¡Se me prendió el bombillo! Con ${name} esto le viene como anillo al dedo:`,
    (name: string) => `🎯 Quien se lleva ${name} suele necesitar también esto. ¡Mire qué buena pareja hacen!`,
  ],
  hot: [
    (name: string) => `🔥 ¡Qué buen gusto tiene usted! ${name} se está vendiendo como pan caliente: es de lo más vendido de la tienda.`,
    (name: string) => `🔥 ¡Usted sí sabe elegir! ${name} está entre lo más vendido: aquí no dura ni para la foto.`,
    (name: string) => `🔥 ¡Ojo de campeón! ${name} es de lo que más nos piden: vuela de la tienda.`,
  ],
  fewLeft: (name: string, left: number) => `⏳ De ${name} solo ${left === 1 ? "queda 1 unidad" : `quedan ${left} unidades`}.`,
  hurry: "¡Aproveche! Si quiere llevarse más, dígamelo antes de que se agote 🏃‍♀️",
  tookLast: (name: string) => `🏆 ¡Se llevó lo último que quedaba de ${name}! Llegó justo a tiempo.`,
  more: "Si quiere algo más, mándeme su foto, que yo no me canso 🤖. Si ya terminó con su apartado, dígamelo.",
  saved: ({ number, units, total }: OrderFigures, until: string | null) =>
    `Listo, su apartado N.º ${number} queda guardado: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.${until ? ` Guardamos los apartados por 9 días: el suyo, hasta el ${until}.` : ""}\n\nSi quiere agregar algo más, mándeme su foto. Cuando quiera finalizar su pedido para que se lo enviemos, dígamelo.`,
  finalize: ({ number, units, total }: OrderFigures, link: string) =>
    `Esta es la factura de su apartado N.º ${number}: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.\n\nRevise que todo esté en orden y finalice su pedido aquí: ${link}\n\nAl confirmar, ahí mismo podrá enviarnos la ubicación donde lo va a recibir.`,
  detail: ({ number, units, total }: OrderFigures, lines: string[]) =>
    `¡Marchando! 📋 Esto es lo que lleva en su apartado N.º ${number}: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.${lines.length ? `\n\n${list(lines)}` : ""}\n\nSi quiere agregar algo más, mándeme su foto. Cuando quiera finalizar su pedido, dígamelo.`,
  nothing: "Ahora mismo no tiene nada apartado 👀. Mándeme la foto del artículo que le guste y la cantidad, y empezamos.",
  change: "Eso se lo arregla una representante. Ya le avisé para que le ayude con el cambio en su apartado 👍.",
  // Las preguntas sobre un cambio terminan en "cambio?": así se sabe que lo próximo que escriba trata de eso.
  changeWhich: (lines: string[]) => `¡Claro que sí! Esto es lo que tiene apartado:\n${list(lines)}\n\n¿Cuál le cambio? Dígame el nombre y cuántas unidades le dejo. Si lo quiere fuera, escriba «quitar» y el nombre ✂️`,
  changeNew: (name: string) => `¡Con gusto se lo cambio! 🔄 ¿Por cuál le cambio? Le quito ${name} cuando me diga. Escríbame el nombre del que quiere, o mándeme su foto.`,
  changeAll: "¡Ay, no me diga eso! 🥺 Va a quedarse sin nada apartado. Si está seguro, escriba «cancelar todo» y se lo quito.",
  changed: (removed: string[], added: string[]) => `✅ ¡Hecho! 🎉${removed.length ? ` Le quité:\n${list(removed)}` : ""}${added.length ? `${removed.length ? "\n\nY le aparté:" : " Le aparté:"}\n${list(added)}` : ""}`,
  leftWith: (left: number) => `le ${left === 1 ? "queda" : "quedan"} ${left}`,
  emptied: "Su apartado quedó vacío 🧹. Cuando otro artículo le haga ojitos, mándeme su foto y la cantidad.",
  unchanged: "Por eso dejé su apartado como estaba. ¿Qué otra cosa le cambio?",
  mostOf: (name: string, left: number) => `De ${name} puede llevar hasta ${left}.`,
  kept: "¡Todo tranquilo! 👌 Su apartado sigue igualito.",
  same: "Así mismo está su apartado ahora, no hubo que tocarle nada 😉.",
  deposit: "Usted ya abonó a ese apartado, así que ese cambio lo hace una representante. Ya le avisé 👍.",
  helpNew: `¿En qué puedo servirle? 😊\n\nVeo que todavía no está registrado con nosotros. Para atenderle mejor, cuénteme: ¿usted es vendedor o le interesa para uso personal? ${kindMark}`,
  /** Lo reconoce desde el saludo. */
  known: (name: string) => `¡Qué bueno saber de usted, ${name}! Ya le tengo en nuestro sistema 😊`,
  askKind: `Para atenderle mejor, cuénteme: ¿usted es vendedor o le interesa para uso personal? ${kindMark}`,
  forSale: `¡Perfecto! 🙌 Para que la mercancía le salga al por mayor, su primera compra tiene que ser de 6 artículos: pueden ser variados o del mismo. ${wholesaleMark}\n\nDespués de esa primera compra, hasta un solo artículo le sale al por mayor.`,
  forSelf: "¡Perfecto! 🙌 Con mucho gusto le atiendo.",
  askData: (isNew: boolean, fields: DataField[], again: boolean) => again
    ? `¡Gracias! Ya casi terminamos. ${dataMark} Solo me falta:\n${list(fields.map(spanishField))}`
    : `${isNew ? "Le voy a registrar yo misma, es rápido y gratis" : "Para poder apartarle, me falta completar sus datos"}. ${dataMark} Mándeme por aquí, por escrito:\n${list(fields.map(spanishField))}\n\nMe lo puede mandar todo en un solo mensaje 😊`,
  registered: (name: string, code: string, details: string[], isNew: boolean) => `✅ ¡Listo, ${name}! Ya ${isNew ? "le registré" : "actualicé sus datos"} en el sistema 🎉\n\nSu código de cliente es *${code}*.\n\nEstos son los datos que guardé:\n${list(details)}\n\nSi algo no está bien, avíseme por aquí.`,
  howItWorks: (days: number) => `Así trabajamos los apartados por WhatsApp conmigo:\n\n1️⃣ Mándeme la foto del artículo que le interesa, o escríbame qué busca.\n2️⃣ Debajo de la foto, escriba la cantidad y el color, el diseño o la talla. Por ejemplo: «3 rojos».\n3️⃣ Yo se lo aparto y le digo cuánto lleva. Se lo guardamos hasta ${days} días.\n4️⃣ Cuando lo quiera recibir, escriba «finalizar pedido».\n\n✍️ Todo es por escrito: las notas de voz no las puedo oír.\n\nSi prefiere que no le haga yo los apartados, escriba «representante» y una representante se comunicará con usted lo antes posible.`,
  whatInterests: "¿Qué artículo le interesa? Mándemelo y empezamos 😍",
  alreadyLikes: (names: string[]) => `Ya tengo anotado lo que le gustó 😍:\n${list(names)}\n\nDígame cuántas unidades quiere${names.length > 1 ? " de cada uno" : ""} y de qué color o diseño, y se lo aparto.`,
  firstRegister: (names: string[], isNew: boolean) => `¡Qué buen ojo! 😍 Ya anoté que le interesa ${names.join(", ")}. ${isNew ? "Para apartárselo, primero le registro" : "Se lo aparto en cuanto complete sus datos"}.`,
  refused: "¡No hay problema! 😊 Escriba «representante» y una representante se comunicará con usted lo antes posible para atenderle.\n\nY si cambia de idea, aquí estoy para ayudarle.",
};

const creoleFields: Record<DataField, string> = { Nombre: "Non", Apellido: "Siyati", Provincia: "Pwovens", Municipio: "Minisipalite", Sector: "Sektè", Dirección: "Adrès (lari, nimewo ak yon referans)" };
const ht: typeof es = {
  offerPerson: "Si ou pito pale ak yon moun, ekri «reprezantan».",
  person: "Dakò! M ap pase ou bay yon reprezantan 🙋‍♀️. L ap ede ou isit la depi li disponib.\n\nSi ou sonje m, ekri «Winky», m ap tounen kouri 🏃",
  back: ["Men mwen! 😎"],
  greet: "Bonjou, bonjou! 🤗 Mwen kontan wè ou.",
  help: ["Kijan m ka ede ou? 😊\n\nSi gen yon atik ki enterese ou, ou ka voye l ban mwen isit la oswa di m sa w ap chèche, m ap ede ou ak anpil plezi."],

  answerLater: "Yon reprezantan ap reponn ou sou sa 🙋‍♀️. Mwen deja avize l, l ap ede ou isit la depi li disponib.",
  voice: "Mwen poko ka tande mesaj vwa 🙉. Ekri sa ou bezwen, oswa voye foto atik la ak kantite a. Si ou pito, yon reprezantan ap koute l isit la.",
  registering: "Men mwen! Pou m ka rezève pou ou, yon reprezantan dwe fini anrejistre ou. Mwen deja avize l, l ap ede ou isit la.",
  oneMoment: ["Touswit! 🏃‍♀️", "Yon ti moman 😊", "Mwen la! Kite m gade 👀", "Mwen resevwa l! 🙌"],
  lookingAtPhoto: ["Mwen resevwa foto a! 📸 Kite m gade l byen 👀", "M ap gade l kounye a! 🔎", "Yon ti segonn, m ap chèche l 📸"],
  retry: "Mwen pèdi siyal la yon ti moman! 📡 Tanpri, repete l pou mwen.",
  tooMany: (count) => `Anpil foto! 😅 Mwen okipe premye ${count} yo. Voye lòt yo ankò, n ap kontinye.`,
  several: "Mwen wè plizyè atik nan foto ou a. Voye yon foto pou chak atik ou vle, m ap rezève yo pou ou.",
  unknownPhoto: "Mwen resevwa foto ou a! 📸 Yon reprezantan ap gade l isit la. Si se yon atik ou vle, voye yon foto kote li parèt byen, m ap chèche l pou ou.",
  missing: "Mwen chèche tout kote 🔎, nou pa gen atik sa a nan magazen nou an.",
  similar: (name, many) => `Nou gen youn ki sanble ak li: ${name}. ${many ? "M ap voye foto sa ki disponib yo. Di m si gen youn ki enterese ou." : "Di m si li enterese ou ak konbyen ou vle, m ap rezève l pou ou."}`,
  also: (options) => `Genyen tou: ${options}.`,
  how: (example, kind) => `Pou m rezève l, ekri ${htKinds[kind]} ou vle a ak kantite a. Pa egzanp: «${example}, 1» ✍️\n\nNon an parèt anba chak foto. Si ou reponn sou foto a sèlman, mwen pa ka wè kiyès li ye.`,
  pickName: (kinds, examples, quantity, again) => `${again ? "Mwen bezwen konnen kiyès 🙏." : "Konsa mwen pa ka rezève l 🙈: lè ou reponn sou yon foto, mwen pa wè kiyès li ye.\n\n"} Ekri ${kindsText(kinds, htKinds, " oswa ")} ou vle a${quantity > 0 ? `, epi m ap rezève ${quantity} pou ou` : " ak kantite a"}. Pa egzanp: ${examples.map((name) => `«${name}${quantity > 0 ? "" : ", 1"}»`).join(" oswa ")}.`.replace("\n\n ", "\n\n"),
  found: [(name) => `Wi, nou genyen! 🎯 Men sa ki disponib${name && ` nan ${name}`} 👇`],
  next: ["Men lòt ankò 👇"],
  availableIn: (options) => `Disponib nan: ${options}`,
  pickListed: "Si gen youn ou renmen 😍, ekri non li ak kantite a, m ap rezève l pou ou.",
  moreLeft: (left) => `Mwen gen ${left} lòt pou m montre ou 👀. Èske ou vle wè lòt?`,
  noMore: "Dakò! 👌 Si ou renmen youn nan sa ou wè yo, ekri non li ak kantite a. Si w ap chèche lòt bagay, di m kisa.",
  noneLeft: "Se tout sa ki disponib pou kounye a 😊. Si ou renmen youn, ekri non li ak kantite a.",
  whichListed: "Di m kiyès nan sa mwen montre ou yo 😄: ekri non ki parèt anba foto a ak konbyen ou vle.",
  notFound: (name) => `Mwen chèche${name ? ` ${name}` : ""} tout kote 🔎, nou pa genyen kounye a. Si ou gen yon foto, voye l pou m chèche yon bagay ki sanble ak li.`,
  insteadOf: (name) => `${name ? `Nou pa gen ${name}` : "Nou pa gen sa"} kounye a 🙈, men gade sa yo, yo ka sèvi ou 👇`,
  sendAgain: "Wi, m ap chèche l pou ou! 🔎 Voye foto atik la ankò, m ap montre ou sa ki pi sanble ak li.",
  cancelled: "Dakò, mwen p ap rezève anyen. Si ou renmen yon lòt atik, voye foto li ban mwen.",
  soldOut: (name) => `Ay! ${name} fini pou kounye a 🥲.`,
  willNotify: "Mwen mete l sou lis datant ou: lè li disponib ankò, m ap ekri ou isit la pou m wè si ou vle m rezève l pou ou.",
  returned: (name, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò. Èske ou vle m rezève l pou ou? Di m konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  returnedOptions: (name, options, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò${options && ` nan: ${options}`}. Èske ou vle m rezève l pou ou? Di m kiyès ak konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  unclear: "Mwen pa byen konprann kantite a 🙈. Di m nimewo a, pa egzanp «2», m ap rezève l pou ou. Oswa ekri «reprezantan» pou ou pale ak yon moun.",
  howMany: (name) => `Konbyen ${name} ou vle mwen rezève pou ou?`,
  meanwhile: "Pandan w ap tann, m ap voye sa ki disponib yo. Di m si gen youn ki enterese ou.",
  whichOne: (name) => `Kiyès nan ${name} ou vle? M ap voye foto sa ki disponib yo.`,
  whichAndHowMany: (name) => `Nou gen ${name}. M ap voye foto sa ki disponib yo. Kiyès ou vle epi konbyen?`,
  limitReached: (name) => `Ou rive nan maksimòm pou yon kòmand pou ${name}. Si ou bezwen plis, yon reprezantan ap ede ou.`,
  onlyLeft: (name, left) => `Pou ${name}, se ${left} sèlman ki rete. Konbyen ou vle mwen rezève pou ou?`,
  upTo: (name, left) => `Pou ${name}, mwen ka rezève jiska ${left} anplis pou ou. Konbyen ou vle?`,
  reserved: (lines) => `✅ Mwen rezève pou ou:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} pou ${price} chak`))}`,
  order: ({ number, units, total, shipping }) => `Rezèvasyon ou Nº ${number} gen ${units} atik, pou ${total}${shipping ? ` ak livrezon ${shipping} ladan l` : ""}.`,
  goesWith: [(name) => `🧩 Gade sa ki mache byen ak ${name}:`],
  hot: [(name) => `🔥 Ou gen bon gou! ${name} ap vann tankou pen cho: se youn nan sa ki pi vann nan boutik la.`],
  fewLeft: (name, left) => `⏳ ${name}: se sèlman ${left} ki rete.`,
  hurry: "Pwofite! Si ou vle plis, di m sa anvan l fini 🏃‍♀️",
  tookLast: (name) => `🏆 Ou pran dènye ${name} ki te rete a! Ou rive jis alè.`,
  more: "Si ou vle lòt bagay, voye foto li ban mwen. Si ou fini ak rezèvasyon ou, di m sa.",
  saved: ({ number, units, total }, until) =>
    `Dakò, rezèvasyon ou Nº ${number} anrejistre: ${units} atik, pou ${total}.${until ? ` Nou kenbe rezèvasyon yo pandan 9 jou: pa ou a, jiska ${until}.` : ""}\n\nSi ou vle ajoute lòt bagay, voye foto li ban mwen. Lè ou vle finalize kòmand ou pou nou voye l ba ou, di m sa.`,
  finalize: ({ number, units, total }, link) =>
    `Men fakti rezèvasyon ou Nº ${number}: ${units} atik, pou ${total}.\n\nVerifye si tout bagay an lòd epi finalize kòmand ou isit la: ${link}\n\nLè ou konfime, w ap ka voye pou nou menm kote a adrès kote ou pral resevwa l.`,
  detail: ({ number, units, total }, lines) =>
    `Men sa ou gen nan rezèvasyon ou Nº ${number}: ${units} atik, pou ${total}. 📋${lines.length ? `\n\n${list(lines)}` : ""}\n\nSi ou vle ajoute lòt bagay, voye foto li ban mwen. Lè ou vle finalize kòmand ou, di m sa.`,
  nothing: "Kounye a ou pa gen anyen ki rezève 👀. Voye foto atik ou renmen an ak kantite a, epi n ap kòmanse.",
  change: "Yon reprezantan ap ede ou ak chanjman nan rezèvasyon ou.",
  changeWhich: (lines) => `Wi! Men sa ou gen ki rezève:\n${list(lines)}\n\nKiyès pou m chanje? Di m non an ak konbyen pou m kite. Si ou pa vle l ankò, ekri «retire» ak non an ✂️`,
  changeNew: (name) => `Dakò! 🔄 Ak kiyès pou m chanje? M ap retire ${name} lè ou di m. Ekri non sa ou vle a, oswa voye foto li.`,
  changeAll: "Ou pap gen anyen ki rezève ankò 🥺. Si ou sèten, ekri «anile tout» epi m ap retire yo.",
  changed: (removed, added) => `✅ Sa fèt! 🎉${removed.length ? ` Mwen retire:\n${list(removed)}` : ""}${added.length ? `${removed.length ? "\n\nEpi mwen rezève:" : " Mwen rezève:"}\n${list(added)}` : ""}`,
  leftWith: (left) => `ou rete ak ${left}`,
  emptied: "Ou pa gen anyen ki rezève ankò 🧹. Lè ou wè yon lòt atik ou renmen, voye foto li ak kantite a.",
  unchanged: "Se poutèt sa mwen kite rezèvasyon ou jan l te ye a. Ki lòt bagay pou m chanje?",
  mostOf: (name, left) => `Pou ${name}, ou ka pran jiska ${left}.`,
  kept: "Dakò! 👌 Rezèvasyon ou rete jan l te ye a.",
  same: "Se konsa rezèvasyon ou ye deja 😉.",
  deposit: "Ou te deja peye yon avans, kidonk se yon reprezantan k ap fè chanjman sa a. Mwen deja avize l 👍.",
  helpNew: `Kijan m ka ede ou? 😊\n\nMwen wè ou poko anrejistre avèk nou. Pou m ka sèvi ou pi byen, di m: èske ou se machann oswa se pou tèt ou? ${kindMark}`,
  known: (name) => `Kontan pale avèk ou, ${name}! Ou deja nan sistèm nou an 😊`,
  askKind: `Pou m ka sèvi ou pi byen, di m: èske ou se machann oswa se pou tèt ou? ${kindMark}`,
  forSale: `Pafè! 🙌 Pou ou jwenn pri an gwo, premye acha ou dwe gen 6 atik: yo ka diferan oswa menm bagay. ${wholesaleMark}\n\nApre premye acha sa a, menm yon sèl atik ap soti nan pri an gwo pou ou.`,
  forSelf: "Pafè! 🙌 M ap ede ou ak anpil plezi.",
  askData: (isNew, fields, again) => again
    ? `Mèsi! Nou prèske fini. ${dataMark} Se sèlman sa ki manke:\n${list(fields.map((field) => creoleFields[field]))}`
    : `${isNew ? "Se mwen k ap anrejistre ou, li rapid epi li gratis" : "Pou m ka rezève pou ou, fòk mwen konplete enfòmasyon ou yo"}. ${dataMark} Ekri m isit la:\n${list(fields.map((field) => creoleFields[field]))}\n\nOu ka voye tout nan yon sèl mesaj 😊`,
  registered: (name, code, details, isNew) => `✅ Sa fèt, ${name}! Mwen ${isNew ? "anrejistre ou" : "mete enfòmasyon ou yo ajou"} nan sistèm nan 🎉\n\nKòd kliyan ou se *${code}*.\n\nMen enfòmasyon mwen sere yo:\n${list(details)}\n\nSi gen yon bagay ki pa bon, di m isit la.`,
  howItWorks: (days) => `Men kijan nou fè rezèvasyon sou WhatsApp avèk mwen:\n\n1️⃣ Voye foto atik ki enterese ou a, oswa ekri sa w ap chèche.\n2️⃣ Anba foto a, ekri kantite a ak koulè a, desen an oswa gwosè a. Pa egzanp: «3 wouj».\n3️⃣ M ap rezève l pou ou epi di ou konbyen li fè. Nou sere l jiska ${days} jou.\n4️⃣ Lè ou vle resevwa l, ekri «fini kòmand».\n\n✍️ Tout bagay fèt alekri: mwen pa ka tande mesaj vwa.\n\nSi ou pito se pa mwen ki fè rezèvasyon yo, ekri «reprezantan» epi yon reprezantan ap kontakte ou pi vit posib.`,
  whatInterests: "Ki atik ki enterese ou? Voye l epi n ap kòmanse 😍",
  alreadyLikes: (names) => `Mwen deja note sa ou te renmen 😍:\n${list(names)}\n\nDi m konbyen ou vle${names.length > 1 ? " nan chak" : ""} ak ki koulè oswa desen, epi m ap rezève l pou ou.`,
  firstRegister: (names, isNew) => `Ou gen bon je! 😍 Mwen note ou enterese nan ${names.join(", ")}. ${isNew ? "Pou m rezève l, fòk mwen anrejistre ou anvan" : "M ap rezève l depi enfòmasyon ou yo konplè"}.`,
  refused: "Pa gen pwoblèm! 😊 Ekri «reprezantan» epi yon reprezantan ap kontakte ou pi vit posib pou ede ou.\n\nSi ou chanje lide, mwen la pou ede ou.",
};

/** Lo último que preguntó Winky fue qué cambiar del apartado. */
export const asksChange = (text: string) => /le cambio\?|pou m chanje\?/.test(text);
/** Lo último que preguntó Winky fue si quiere ver más opciones. */
export const asksMore = (text: string) => /¿Quiere ver más\?|Èske ou vle wè lòt\?/.test(text);
/** Ya se le preguntó si de verdad lo quiere cancelar todo. */
export const asksCancelAll = (text: string) => /«(cancelar todo|anile tout)»/.test(text);
export const assistantTexts = (language: Language) => language === "ht" ? ht : es;
export type { DataField };
