import { catalogMessage } from "@/lib/customer-catalog";
import type { Language } from "@/lib/i18n";

/** Con lo que empieza cada día de conversación en creol. El saludo en español se cambia en Configuración > Winky. */
export const creoleGreeting = "Bonjou! 🤗 Mwen se Winky, asistan dijital Winkel: rapid, kè kontan, epi san lè manje 😄";
const fixedGreeting = "¡Saludos! 🤗 Soy Winky, tu asistente digital de Winkel: rápido, alegre y sin hora de almuerzo 😄";
/** Los saludos que traía el sistema antes pasan al de ahora. Uno escrito por la tienda no se toca. */
export const greetingOrShort = (saved: string) => /Le asiste Winky, su representante digital[^]*sin hora de almuerzo/.test(saved) || /^¡Saludos! 🤗 Soy Winky, [st]u asistente digital de Winkel\.$/.test(saved.trim()) ? fixedGreeting : saved;
/** "LUIS" → "Luis": en mayúsculas parece que se le grita. */
const softName = (name: string) => name === name.toUpperCase() ? name.toLowerCase().replace(/(^|[\s-])\p{L}/gu, (letter) => letter.toUpperCase()) : name;

type DataField = "Nombre" | "Apellido" | "Provincia" | "Municipio" | "Sector" | "Dirección";
export const dataFields: DataField[] = ["Nombre", "Apellido", "Provincia", "Municipio", "Sector", "Dirección"];
/** Cómo se resalta cada dato en la pregunta. También dice después cuál se le preguntó. */
const askedWords: Record<DataField, [string, string]> = { Nombre: ["NOMBRE", "NON"], Apellido: ["APELLIDO", "SIYATI"], Provincia: ["PROVINCIA", "PWOVENS"], Municipio: ["MUNICIPIO", "MINISIPALITE"], Sector: ["SECTOR", "SEKTÈ"], Dirección: ["DIRECCIÓN", "ADRÈS"] };
/** Lo que hace falta para preguntar un dato. "again": contestó y no se entendió. "options": los municipios entre los que elige. */
type Question = { isNew: boolean; first?: boolean; again?: boolean; province?: string; options?: string[] };
const list = (lines: string[]) => lines.map((line) => `• ${line}`).join("\n");

/** Con esto se reconoce después, en cualquier idioma, qué se le preguntó ya para registrarlo. */
/** Con esto se sabe que ya se le explicó lo de la foto y el catálogo. */
export const catalogHint = "👀📲";
export const kindMark = "🛍️";
/** Una lista numerada en mensajes que WhatsApp no corte. */
const listParts = (intro: string, options: string[], end: string) => {
  const lines = options.map((option, index) => `${index + 1}. ${option}`);
  const parts = Array.from({ length: Math.ceil(lines.length / 120) }, (_, index) => lines.slice(index * 120, (index + 1) * 120).join("\n"));
  parts[0] = `${intro}\n\n${parts[0]}`;
  if (end) parts[parts.length - 1] += `\n\n${end}`;
  return parts;
};
export const dataMark = "📋";
export const wholesaleMark = "📦";
/** Va en el aviso de que con 6 artículos sale al por mayor: así se sabe si ya se le explicó. */
export const bulkMark = "🏷️";
/** Está corrigiendo un dato que ya tenía guardado. */
export const editMark = "✏️";

/** Encabeza cada mensaje: el cliente siempre sabe que no le escribe una persona. */
export const signature = "🤖 *Winky*";

type OrderFigures = { number: number; units: number; total: string; shipping: string | null };

/** Cómo se distinguen las opciones de un artículo. */
export type OptionKind = "color" | "design" | "size";
const kindsText = (kinds: OptionKind[], names: Record<OptionKind, string>, or: string) => [...new Set(kinds)].map((kind) => names[kind]).join(or);
const esKinds = { color: "el color", design: "el diseño", size: "la talla" };
const htKinds = { color: "koulè a", design: "desen an", size: "gwosè a" };

/** Winky nunca manda a nadie donde una vendedora por su cuenta: le pregunta qué prefiere. */
const keepOrPerson = "🤖 Escribe *SEGUIR* y sigo atendiéndote yo\n\n🙋‍♀️ Escribe *REPRESENTANTE* si prefieres una persona";
const keepOrPersonHt = "🤖 Ekri *KONTINYE* epi m ap kontinye ede ou\n\n🙋‍♀️ Ekri *REPREZANTAN* si ou pito yon moun";

const es = {
  offerPerson: "¿Prefieres una persona? Escribe «representante».",
  person: "¡Entendido! Te paso con una representante de carne y hueso 🙋‍♀️. Te atenderá por aquí en cuanto esté disponible.\n\nSi me extrañas, escribe «Winky» y vuelvo corriendo 🏃",
  /** Pidió una persona y las vendedoras no están. */
  points: (name: string, balance: string, coming: number, missing: number, minimum: string) => `🐾 *TUS WINKY PUNTOS*\n\n${name ? `${name}, tienes` : "Tienes"} *${balance}*.${coming > 0 ? `\n\n🚚 Vienen en camino *${coming.toLocaleString("en-US")}* más: se suman cuando recibas tu pedido.` : ""}\n\n${missing > 0
    ? `🎯 Se usan desde ${minimum}: te faltan *${missing.toLocaleString("en-US")}*.`
    : "✅ Ya puedes usarlos como descuento. En la página los pones tú en tu carrito; por aquí, escribe *REPRESENTANTE* y te los aplican."}\n\nGanas 1 por cada RD$100 en productos, también si compras por WhatsApp.`,
  /** Respondió NO al mensaje de los clientes que dejaron de comprar. */
  refusal: "Entendido 👌 Gracias por avisarnos.\n\nSi algún día necesitas algo, aquí me tienes 🐾",
  hiddenNumber: "📱 Me encanta que quieras comprar, pero WhatsApp no me enseña tu número y sin él no puedo apartarte nada.\n\nEscríbeme aquí tu *NÚMERO DE TELÉFONO* y una representante te atiende.",
  hiddenThanks: "¡Gracias! 📱 Ya le pasé tu número a una representante. Te atenderá por aquí mismo.",
  personAway: "¡Entendido! Ya le dejé tu mensaje a una representante 🙋‍♀️. Atienden de *lunes a viernes, de 8 a. m. a 6 p. m.*, y te escribirá cuando vuelva.\n\nPero yo no duermo 🤖: si quieres apartar algo *ahora mismo*, mándame la *FOTO* y la cantidad, o escribe *CATÁLOGO* y eliges ahí 🛍️",
  back: ["¡Aquí estoy, presente y peinada! 😎", "¡Llegó Winky, que no cunda el pánico! 🦸", "¿Me llamaste? ¡Vine volando! 🚀"],
  /** Si vuelve a saludar el mismo día. */
  greet: ["¡Hola, hola! 🤗 Qué alegría verte otra vez.", "¡Volviste! 🥳 Ya te estaba extrañando.", "¡Mira quién está de vuelta! 😄", "¡Hola de nuevo! 👋 Aquí sigo, firme en mi puesto.", "¡Qué bueno que regresaste! 💃"],
  help: ["¿En qué te puedo servir? 😊", "Dime, ¿en qué te ayudo? 😊", "¿Qué necesitas hoy? 😊"],
  answerLater: `Eso no lo sé con seguridad 🤔, y prefiero no inventarte.\n\n${keepOrPerson}`,
  voice: "Las notas de voz todavía no las puedo oír 🙉. Escríbeme lo que necesitas, o mándame la foto del artículo y la cantidad.",
  registering: `No pude guardar tus datos 😔. Mándamelos otra vez en un momento y lo intento de nuevo.\n\n${keepOrPerson}`,
  retry: "¡Se me fue la señal un segundito! 📡 ¿Me lo repites, por favor?",
  tooMany: (count: number) => `¡Wao, cuántas fotos! 😅 Atendí las primeras ${count}. Mándame otra vez las demás y seguimos.`,
  several: "¡Ahí hay de todo, como en botica! 😄 Mándame una foto de cada artículo que te interese y te lo aparto.",
  unknownPhoto: "¡Me llegó tu foto! 📸 Si es de un artículo, no lo distingo bien: mándame una de cerca, o escríbeme su nombre. Si es un comprobante de pago, queda para revisión.",
  missing: "Este lo busqué hasta debajo de la mesa 🔎 y no lo tenemos en nuestra tienda.",
  similar: (name: string, many: boolean) => `Pero no te me pongas triste, que tenemos uno parecido: ${name} 😉. ${many ? "Te mando las fotos de los que hay disponibles. Déjame saber si te interesa alguno." : "Déjame saber si te interesa y cuántas unidades, y te lo aparto."}`,
  also: (options: string) => `También hay: ${options}.`,
  how: (example: string, kind: OptionKind) => `Para apartártelo, escríbeme ${esKinds[kind]} que te interesa y la cantidad. Por ejemplo: «${example}, 1 unidad» ✍️\n\nEl nombre sale debajo de cada foto. Si solo respondes encima de la foto, no puedo ver cuál es.`,
  pickName: (kinds: OptionKind[], examples: string[], quantity: number, again: boolean) => again
    ? `Me falta saber cuál es 🙏. Escribe ${kindsText(kinds, esKinds, " o ")}, tal como sale debajo de la foto${quantity > 0 ? `, y te aparto ${quantity}` : ", y la cantidad"}. Por ejemplo: ${examples.map((name) => `«${name}${quantity > 0 ? "" : ", 1 unidad"}»`).join(" o ")}.`
    : `Así no puedo apartártelo 🙈: cuando me respondes encima de una foto, no me sale cuál es.\n\nEscríbeme ${kindsText(kinds, esKinds, " o ")} que te interesa${quantity > 0 ? `, y te aparto ${quantity}` : " y la cantidad"}. Por ejemplo: ${examples.map((name) => `«${name}${quantity > 0 ? "" : ", 1 unidad"}»`).join(" o ")}.`,
  found: [
    (name: string) => `¡Eso sí lo tenemos! 🎯 Mira lo que hay disponible${name && ` en ${name}`} 👇`,
    (name: string) => `¡Llegaste al lugar correcto! 😎 Esto es lo que tengo disponible${name && ` en ${name}`} 👇`,
    (name: string) => `¡Déjame abrirte la vitrina! 🛍️ Mira lo que hay disponible${name && ` en ${name}`} 👇`,
  ],
  next: ["¡Marchando otra tanda! 🏃 Mira estos 👇", "¡Y sigue la función! 🎬 Aquí van más 👇", "¡Hay más de donde salieron esos! 😄 Mira 👇"],
  availableIn: (options: string) => `Disponible en: ${options}`,
  pickListed: "Si alguno te hace ojitos 😍, escríbeme su nombre y la cantidad, y te lo aparto.",
  // La pregunta termina siempre igual: así se sabe que un «sí» pide ver los siguientes.
  moreLeft: (left: number) => `Y todavía ${left === 1 ? "me queda 1" : `me quedan ${left}`} por enseñarte 👀. ¿Quieres ver más?`,
  noMore: "¡Perfecto! 👌 Si alguno de los que viste te gustó, escríbeme su nombre y la cantidad. Y si andas buscando otra cosa, dime cuál.",
  noneLeft: "Esos son todos los que tengo disponibles por ahora 😊. Si alguno te gustó, escríbeme su nombre y la cantidad.",
  whichListed: "¡Me encanta la decisión! 😄 Dime cuál de los que te enseñé: escríbeme el nombre que sale debajo de la foto y cuántas unidades.",
  /** Va con lo que se busca por escrito. */
  photoOrCatalog: `📸 *¿NO ES ESO LO QUE QUIERES?*\n\nMándame la *FOTO* del artículo y la cantidad, y te lo aparto.\n\n🛍️ ¿No tienes la foto? Escribe *CATÁLOGO* ${catalogHint}`,
  steppedIn: "¡No tienes que esperar! Yo misma te hago el apartado 💁‍♀️",
  notFound: (name: string) => `Busqué${name ? ` ${name}` : ""} hasta en el último tramo 🔎 y ahora mismo no tenemos. Si tienes una foto, mándamela para buscarte algo parecido.`,
  insteadOf: (name: string) => `${name ? `De ${name}` : "De eso"} ahora mismo no tenemos 🙈, pero mira estos, que te pueden servir 👇`,
  sendAgain: "¡Claro que te lo busco! 🔎 Mándame otra vez la foto de ese artículo y te enseño lo más parecido que tengamos.",
  cancelled: "¡Todo tranquilo! No te aparto nada 👌. Si otro artículo te hace ojitos, mándame su foto.",
  soldOut: (name: string) => `¡Ay! ${name} voló y está agotado ahora mismo 🥲.`,
  willNotify: "Ya lo anoté en tu lista de espera: cuando vuelva, te escribo por aquí para ver si te lo aparto.",
  returned: (name: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez. ¿Te lo aparto? Dime cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  returnedOptions: (name: string, options: string, customer: string) => `¡${customer}, volvió, volvió! 🎉 ${name} está disponible otra vez${options && ` en: ${options}`}. ¿Te lo aparto? Dime cuál y cuántas unidades.\n\nTodavía no está apartado, y este se va rápido 🏃.`,
  unclear: "🤔 *¿CUÁNTAS UNIDADES QUIERES?*\n\nNo entendí la cantidad. Escríbeme el número, por ejemplo *2*, y te lo aparto.",
  howMany: (name: string) => `¡Buen gusto! 😍 ¿Cuántas unidades de ${name} te aparto?`,
  meanwhile: "Mientras tanto, mira estos que sí hay disponibles 👀. Déjame saber si te interesa alguno.",
  whichOne: (name: string) => `¿Cuál quieres de ${name}? Te mando las fotos de los que hay disponibles.`,
  whichAndHowMany: (name: string) => `Tenemos ${name}. Te mando las fotos de los que hay disponibles. ¿Cuál quieres y cuántas unidades?`,
  limitReached: (name: string) => `Ya llegaste al máximo por pedido de ${name}. ¿Te muestro otra cosa?`,
  onlyLeft: (name: string, left: number) => `De ${name} solo ${left === 1 ? "queda 1" : `quedan ${left}`}. ¿Cuántas te aparto?`,
  upTo: (name: string, left: number) => `De ${name} puedo apartarte hasta ${left} más. ¿Cuántas quieres?`,
  reserved: (lines: { quantity: number; name: string; price: string }[]) => `✅ ¡Hecho! 🎉 Te aparté:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} a ${price}`))}`,
  order: ({ number, units, total, shipping }: OrderFigures) => `Tu apartado N.º ${number} lleva ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}${shipping ? ` con el envío de ${shipping}` : ""}.`,
  goesWith: [
    (name: string) => `🧩 Y para que ${name} no se sienta solo en tu casa, mira lo que le combina perfecto:`,
    (name: string) => `💡 ¡Se me prendió el bombillo! Con ${name} esto le viene como anillo al dedo:`,
    (name: string) => `🎯 Quien se lleva ${name} suele necesitar también esto. ¡Mira qué buena pareja hacen!`,
  ],
  hot: [
    (name: string) => `🔥 ¡Qué buen gusto tienes! ${name} se está vendiendo como pan caliente: es de lo más vendido de la tienda.`,
    (name: string) => `🔥 ¡Tú sí sabes elegir! ${name} está entre lo más vendido: aquí no dura ni para la foto.`,
    (name: string) => `🔥 ¡Ojo de campeón! ${name} es de lo que más nos piden: vuela de la tienda.`,
  ],
  fewLeft: (name: string, left: number) => `⏳ De ${name} solo ${left === 1 ? "queda 1 unidad" : `quedan ${left} unidades`}.`,
  hurry: "¡Aprovecha! Si quieres llevarte más, dímelo antes de que se agote 🏃‍♀️",
  tookLast: (name: string) => `🏆 ¡Te llevaste lo último que quedaba de ${name}! Llegaste justo a tiempo.`,
  /** Terminó por hoy. Sin apartado, solo se despide. */
  done: (order: Pick<OrderFigures, "number" | "units" | "total"> | null, until: string | null) => `✅ *¡TODO LISTO POR HOY!*\n\n${order ? `Tu apartado *N.º ${order.number}* queda guardado: ${order.units} ${order.units === 1 ? "artículo" : "artículos"}, ${order.total}${until ? `. Te lo reservo hasta el *${until}*` : ""} 📅\n\n🚚 Cuando quieras recibirlo, escribe *FINALIZAR PEDIDO*.\n\n` : ""}Gracias por elegir Winkel 🤗. Cuando regreses, escríbeme y con gusto te atiendo.`,
  finalize: ({ number, units, total }: OrderFigures) =>
    `Esta es la factura de tu apartado N.º ${number}: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.\n\nRevisa que todo esté en orden 👀`,
  /** Se confirma por aquí mismo, sin enlace. Lleva el total: si cambia antes del «sí», se vuelve a preguntar. */
  askConfirm: (total: string) => `🚨 *¿CONFIRMAS TU PEDIDO?* 🚨\n\n🧾 Total: *${total}*\n\n✅ Escribe *SÍ* y lo confirmo\n\n✂️ Escribe *QUITAR* y el nombre, si no quieres algo\n\n❌ Escribe *NO* y lo dejo apartado`,
  totalChanged: "⚠️ El total de tu pedido cambió. Míralo otra vez antes de confirmarlo.",
  confirmLater: "👌 ¡Sin prisa! No lo confirmé: tu apartado sigue guardado. Cuando estés listo, escribe *FINALIZAR PEDIDO*.",
  confirmed: (number: number, total: string) => `✅ *¡PEDIDO CONFIRMADO!* 🎉\n\nTu pedido N.º ${number}, por ${total}, ya está en marcha.`,
  sendPlace: (link: string, known: boolean) => known
    ? `📍 *TU UBICACIÓN*\n\nYa tenemos una ubicación tuya. Si lo vas a recibir en otro lugar, mándanos la nueva aquí:\n\n👉 ${link}`
    : `📍 *¿DÓNDE LO VAS A RECIBIR?*\n\nMándanos la ubicación con este enlace:\n\n👉 ${link}\n\n⏰ ¿No estás allá ahora? Guarda este mensaje y envíala cuando llegues, antes de que salga tu pedido. También puedes marcar el lugar en el mapa.`,
  confirmFailed: "😔 *NO PUDE CONFIRMARLO TODAVÍA*\n\nTu apartado sigue guardado. Escribe *FINALIZAR PEDIDO* en un momento y lo intento otra vez.",
  confirmBlocked: "😔 *NO PUDE CONFIRMAR TU PEDIDO*\n\nYa le avisé a una representante para que lo revise contigo.",
  detail: ({ number, units, total }: OrderFigures, lines: string[]) =>
    `¡Marchando! 📋 Esto es lo que llevas en tu apartado N.º ${number}: ${units} ${units === 1 ? "artículo" : "artículos"}, por ${total}.${lines.length ? `\n\n${list(lines)}` : ""}\n\nSi quieres agregar algo más, mándame su foto. Cuando quieras finalizar tu pedido, dímelo.`,
  nothing: "Ahora mismo no tienes nada apartado 👀. Mándame la foto del artículo que te guste y la cantidad, y empezamos.",
  change: "🤔 *¿QUÉ TE CAMBIO?*\n\nNo entendí bien lo que quieres hacer con tu apartado.\n\n✂️ Escribe *QUITAR* y el nombre del artículo\n\n❌ Escribe *CANCELAR TODO*\n\n📋 Escribe *VER MI APARTADO*",
  // Las preguntas sobre un cambio terminan en "cambio?": así se sabe que lo próximo que escriba trata de eso.
  changeWhich: (lines: string[]) => `Esto es lo que tienes apartado:\n${lines.map((line, index) => `*${index + 1}.* ${line}`).join("\n")}\n\n🤔 *¿CUÁL TE CAMBIO?*\n\n✂️ Escribe *QUITAR* y el número o el nombre\n\n🔢 O el nombre y con cuántas te quedas`,
  changeNew: (name: string) => `¡Con gusto te lo cambio! 🔄 ¿Por cuál te cambio? Te quito ${name} cuando me digas. Escríbeme el nombre del que quieres, o mándame su foto.`,
  changeAll: "🚨 *¿SEGURO QUE CANCELO TODO TU APARTADO?* 🚨\n\n✅ Escribe *SÍ* y lo cancelo\n\n❌ Escribe *NO* y lo dejo como está",
  changed: (removed: string[], added: string[]) => `✅ ¡Hecho! 🎉${removed.length ? ` Te quité:\n${list(removed)}` : ""}${added.length ? `${removed.length ? "\n\nY te aparté:" : " Te aparté:"}\n${list(added)}` : ""}`,
  leftWith: (left: number) => `te ${left === 1 ? "queda" : "quedan"} ${left}`,
  emptied: "Tu apartado quedó vacío 🧹. Cuando otro artículo te haga ojitos, mándame su foto y la cantidad.",
  unchanged: "Por eso dejé tu apartado como estaba. ¿Qué otra cosa te cambio?",
  mostOf: (name: string, left: number) => `De ${name} puedes llevar hasta ${left}.`,
  kept: "¡Todo tranquilo! 👌 Tu apartado sigue igualito.",
  same: "Así mismo está tu apartado ahora, no hubo que tocarle nada 😉.",
  deposit: `Ya abonaste a ese apartado, y por eso no le puedo quitar nada yo 🙏.\n\n${keepOrPerson}`,
  // Un pedido que llegó del catálogo. Las preguntas terminan en "retirar alguno?" o "retirar algo más?".
  orderAsk: (order: string, gone: string[]) => `¡Recibí tu pedido! 🛒\n\n${order}${gone.length ? `\n\nDe esto ya no hay suficiente, y lo ajusté:\n${list(gone)}` : ""}`,
  /** Las preguntas van en su propio mensaje: con una lista larga encima, se perdían. */
  orderAskAll: "🛑 *¿TE INTERESAN TODOS?* 🛑\n\n✅ Escribe *SÍ* si los quieres todos\n\n✂️ Escribe *RETIRAR* si quieres quitar alguno\n\n❌ Escribe *CANCELAR* si ya no lo quieres",
  orderAskSure: "🚨 *¿SEGURO QUE LO QUIERES ASÍ?* 🚨\n\n✅ Escribe *SÍ* y te lo aparto\n\n✂️ Escribe *RETIRAR* si quieres quitar algo más\n\n❌ Escribe *CANCELAR* si ya no lo quieres",
  orderAskWhich: "✂️ *¿CUÁL QUIERES RETIRAR?*\n\nEscribe su *número* en la lista, o una palabra del nombre. Pueden ser varios.",
  orderWhichOf: (names: [number: number, name: string][]) => `🤔 *¿CUÁL DE ESTOS QUIERES RETIRAR?*\n\n${names.map(([number, name]) => `*${number}.* ${name}`).join("\n")}\n\n👉 Escribe el *número*, o *TODOS*`,
  orderHowMany: (name: string, quantity: number) => `🤔 *¿CUÁNTAS QUIERES RETIRAR?*\n\nTienes *${quantity} unidades* de ${name}.\n\n👉 Escribe *${quantity}* para quitarlas todas\n\n👉 Escribe *1* para quitar solo una`,
  orderTook: (changes: string[]) => `✅ *LISTO*\n${list(changes)}`,
  /** Lo escribió la IA, para aclarar lo que no se entendió. */
  orderUnclear: (question: string) => `🤔 *NO TE ENTENDÍ BIEN*\n\n${question || "¿A qué te refieres? Dímelo con otras palabras."}`,
  orderAskCancel: "🚨 *¿SEGURO QUE CANCELO EL PEDIDO?* 🚨\n\n✅ Escribe *SÍ* y lo cancelo\n\n❌ Escribe *NO* y lo dejo como está",
  /** Lo que ya está apartado se quita solo cuando lo confirma. */
  changeSure: (names: string[]) => `🚨 *¿SEGURO QUE TE QUITO ESTO?* 🚨\n\n${list(names)}\n\n✅ Escribe *SÍ* y te lo quito\n\n❌ Escribe *NO* y lo dejo como está`,
  orderNotYet: (order: string) => `📋 Este es tu pedido. *Todavía no está apartado*:\n\n${order}`,
  cancelledAll: "❌ *APARTADO CANCELADO*\n\nYa no tienes nada apartado 👌.",
  placeFailed: "😔 *NO PUDE APARTARLO TODAVÍA*\n\nTu pedido sigue guardado. Escribe *SÍ* en un momento y lo intento otra vez.",
  goOn: "¡Perfecto! Sigo contigo 🤗\n\n🛍️ Mándame la *foto* del artículo, o escríbeme *qué buscas*.\n\n📖 Escribe *CATÁLOGO* y te mando todo lo que hay disponible.",
  /** El mismo que se manda desde «Enviar catálogo». */
  catalog: catalogMessage,
  /** Después de apartar, cambiar o cancelar: qué puede hacer ahora. */
  /** Primero, si ya terminó; después, lo demás que puede hacer. */
  nextSteps: (hasOrder: boolean) => `👇 *¿ESO ES TODO POR HOY?*\n\n✅ Escribe *LISTO* si ya terminaste${hasOrder ? ": te guardo tu apartado" : ""}\n\n*O si quieres hacer algo más:*\n\n🛍️ Escribe *SEGUIR* para apartar más conmigo\n\n📖 Escribe *CATÁLOGO* para ver todo lo que hay${hasOrder ? "\n\n📋 Escribe *VER MI APARTADO*\n\n🚚 Escribe *FINALIZAR PEDIDO* para que te lo enviemos\n\n❌ Escribe *CANCELAR TODO*" : ""}\n\n🙋‍♀️ Escribe *REPRESENTANTE* si prefieres que te atienda una persona`,
  orderSure: (count: string) => `¡Perfecto! 👌 Son ${count}.`,
  orderChanged: (changes: string[], order: string) => `✅ Listo:\n${list(changes)}\n\nTu pedido queda así:\n\n${order}`,
  orderRemoved: (name: string) => `Retiré ${name}`,
  orderNow: (name: string, quantity: number) => `${name}: ahora ${quantity}`,
  orderAgain: (order: string) => `Todavía tengo tu pedido esperando 🛒\n\n${order}`,
  orderReminder: "🛒 *TU PEDIDO SIGUE ESPERANDO*\n\n✅ Escribe *SÍ* si te interesa todo\n\n✂️ Escribe *RETIRAR* si quieres quitar alguno\n\n❌ Escribe *CANCELAR* si ya no lo quieres",
  /** "maybe": ya llega a 6, pero no se pudieron leer los precios al por mayor. */
  orderTotal: (total: string, rate: "retail" | "wholesale" | "maybe") => rate === "wholesale" ? `*Total al por mayor: ${total}*` : `*Total al detalle: ${total}*${rate === "maybe" ? "\nLlevas 6 o más: puede salirte al por mayor. Te doy el total final al apartarlo." : ""}`,
  orderLine: (number: number, name: string, quantity: number, amount: string) => `*${number}.* ${name}\n     Cantidad: ${quantity}${amount && ` · ${amount}`}`,
  orderCount: (units: number, total: string, wholesale: boolean) => `${units} ${units === 1 ? "artículo" : "artículos"}${total ? `, por ${total} al ${wholesale ? "por mayor" : "detalle"}` : ""}`,
  orderGone: "¡Ay! Lo que elegiste se acaba de agotar 🥲. Abre otra vez el catálogo para ver lo que hay ahora, o dime qué buscas.",
  orderCancelled: "❌ *PEDIDO CANCELADO*\n\n¡Todo tranquilo! No te aparté nada de ese pedido 👌.",
  orderNotPlaced: (names: string[]) => `Esto no te lo pude apartar, porque ya no hay suficiente:\n${list(names)}`,
  /** En su primera compra, mientras no llega a 6. La primera vez se le explica; después, solo lo que le falta. */
  bulk: (units: number, missing: number, days: number, told: boolean) => told
    ? `${bulkMark} Llevas ${units} ${units === 1 ? "artículo" : "artículos"}: con *${missing} más* te sale *al por mayor*, más barato.`
    : `${bulkMark} *¡CON 6 ARTÍCULOS TE SALE MÁS BARATO!*\n\nEn tu primera compra, si llevas *6 artículos*, variados o del mismo, el precio te sale *al por mayor*. Llevas ${units}: te ${missing === 1 ? "falta" : "faltan"} *${missing}*.\n\n📅 Si quieres, aparta lo que llevas y complétalo más adelante: te lo guardo hasta ${days} días.\n\n🛒 Si no, puedes comprar así mismo, al detalle.`,
  orderNext: (days: number) => `Te lo guardo hasta *${days} días* ⏳`,
  orderRegister: (isNew: boolean) => `¡Excelente! 🎉 Ya tengo tu pedido confirmado. ${isNew ? "Solo me falta registrarte" : "Solo me falta completar tus datos"}, y te lo aparto enseguida.`,
  helpNew: `Dime: ¿eres vendedor o compras para uso personal? ${kindMark}`,
  /** Lo reconoce desde el saludo. */
  known: (name: string) => `¡Qué bueno verte, ${softName(name)}!`,
  askKind: `¿Eres vendedor o compras para uso personal? ${kindMark}`,
  forSale: `¡Perfecto! 🙌 Para que la mercancía te salga al por mayor, tu primera compra tiene que ser de 6 artículos: pueden ser variados o del mismo. ${wholesaleMark}\n\nDespués de esa primera compra, hasta un solo artículo te sale al por mayor.`,
  forSelf: "¡Perfecto! 🙌 Con mucho gusto te atiendo.",
  /** Un dato por mensaje: si se piden juntos, se mezclan. */
  askData: (field: DataField, { isNew, first, again, province, options }: Question) => {
    const question = { Nombre: "¿Cuál es tu *NOMBRE*?", Apellido: "¿Y tu *APELLIDO*?", Provincia: "¿En qué *PROVINCIA* vives?", Municipio: `¿En qué *MUNICIPIO*${province ? ` de ${province}` : ""} vives?`, Sector: "¿En qué *SECTOR* o barrio vives?", Dirección: "¿Cuál es tu *DIRECCIÓN*? Ponme la calle, el número y alguna referencia." }[field];
    const before = first ? isNew ? "Te voy a hacer unas preguntas para registrarte en el sistema. Es rápido y gratis, y vamos una por una 😊\n\n" : "Para poder apartarte artículos me falta completar tus datos. Te los pregunto uno por uno 😊\n\n"
      : again ? "No lo entendí bien 🙈. Dime solo ese dato, por favor.\n\n" : "¡Gracias! ";
    return `${before}${dataMark} ${question}${again && options?.length ? `\n\nPuede ser: ${options.join(", ")}.` : ""}`;
  },
  /** El lugar se parece a uno de verdad: se le pregunta si es ese. "sectors.ts" lee esta pregunta. */
  askPlace: (field: DataField, name: string, of?: string) => `${dataMark} *${askedWords[field][0]}*: ¿quisiste decir *${name}*${of ? `, de ${of}` : ""}? 🤔\n\nRespóndeme *sí*, o escríbeme cómo se llama.`,
  /** No se entendió el lugar: la lista para que elija. Va por partes si es larga. */
  placeList: (field: DataField, options: string[], of?: string) => listParts(`No lo entendí bien 🙈, pero aquí te ayudo.\n\n${dataMark} *${askedWords[field][0]}*: ${{ Provincia: "estas son las provincias", Municipio: "estos son los municipios", Sector: "estos son los sectores" }[field as "Sector"]}${of ? ` de ${of}` : ""}. Respóndeme con el *número* o el nombre:`, options, field === "Sector" ? "¿No ves el tuyo? Escríbeme cómo le dicen y lo anoto así ✍️" : ""),
  /** La lista ya se le mandó: no se le repite entera. */
  placeAgain: (field: DataField) => `${dataMark} *${askedWords[field][0]}*: ese no lo encuentro 🙈. Busca el tuyo en la lista que te mandé 👆 y escríbeme su *número*.`,
  /** Algo de lo que ya dio está mal, y todavía no está registrado. */
  fixSignup: (details: string[]) => `¡Claro! Dime cuál está mal y cómo va, por ejemplo: «mi sector es Centro» ✍️${details.length > 0 ? `\n\nEsto es lo que llevo anotado:\n${list(details)}` : ""}`,
  registered: (name: string, code: string, details: string[], isNew: boolean) => `✅ ¡Listo, ${name}! Ya ${isNew ? "te registré" : "actualicé tus datos"} en el sistema 🎉\n\nTu código de cliente es *${code}*.\n\nEstos son los datos que guardé:\n${list(details)}\n\nSi algo está mal o lo quieres cambiar, dímelo y lo corrijo yo misma ✍️`,
  /** Quiere corregir y no dijo qué. */
  askWhichData: (details: string[]) => `${editMark} ¿Qué *DATO* quieres corregir?\n\nEsto es lo que tengo guardado:\n${list(details)}`,
  askNewData: (field: DataField, { again, province, options }: Omit<Question, "isNew">) => `${again ? "No lo entendí bien 🙈.\n\n" : ""}${editMark} ${{ Nombre: "¿Cuál es tu *NOMBRE* correcto?", Apellido: "¿Cuál es tu *APELLIDO* correcto?", Provincia: "¿Cuál es la *PROVINCIA* correcta?", Municipio: `¿Cuál es el *MUNICIPIO* correcto${province ? `, en ${province}` : ""}?`, Sector: "¿Cuál es tu *SECTOR* o barrio correcto?", Dirección: "¿Cuál es tu *DIRECCIÓN* correcta? Ponme la calle, el número y alguna referencia." }[field]}${again && options?.length ? `\n\nPuede ser: ${options.join(", ")}.` : ""}`,
  dataChanged: (details: string[], more: boolean) => `✅ *¡CORREGIDO!* Ya lo cambié en el sistema:\n${list(details)}${more ? "" : "\n\n¿Algo más que corregir? Dímelo por aquí 😊"}`,
  dataSame: (details: string[]) => `✅ Así mismo lo tengo guardado:\n${list(details)}\n\nSi hay algo distinto, escríbeme el dato como debe quedar.`,
  dataFailed: `No pude guardar el cambio 😔. Escríbemelo otra vez en un momento.\n\n${keepOrPerson}`,
  howItWorks: (days: number) => `Para apartar conmigo:\n\n1️⃣ Mándame la foto del artículo, o escríbeme qué buscas.\n2️⃣ Dime la cantidad y el color, el diseño o la talla. Por ejemplo: «3 rojos».\n3️⃣ Te lo guardo hasta ${days} días. Cuando lo quieras recibir, escribe «finalizar pedido».\n\n✍️ Todo por escrito: las notas de voz no las puedo oír. Si prefieres una persona, escribe «representante».`,
  whatInterests: "¿Qué artículo te interesa? Mándamelo y empezamos 😍",
  alreadyLikes: (names: string[]) => `Ya tengo anotado lo que te gustó 😍:\n${list(names)}\n\nDime cuántas unidades quieres${names.length > 1 ? " de cada uno" : ""} y de qué color o diseño, y te lo aparto.`,
  firstRegister: (names: string[], isNew: boolean) => `¡Qué buen ojo! 😍 Ya anoté que te interesa ${names.join(", ")}. ${isNew ? "Para apartártelo, primero te registro" : "Te lo aparto en cuanto completes tus datos"}.`,
  refused: "¡No hay problema! 😊 Escribe «representante» y una representante se comunicará contigo lo antes posible para atenderte.\n\nY si cambias de idea, aquí estoy para ayudarte.",
};

const ht: typeof es = {
  offerPerson: "Ou pito yon moun? Ekri «reprezantan».",
  person: "Dakò! M ap pase ou bay yon reprezantan 🙋‍♀️. L ap ede ou isit la depi li disponib.\n\nSi ou sonje m, ekri «Winky», m ap tounen kouri 🏃",
  points: (name, balance, coming, missing, minimum) => `🐾 *PWEN WINKY OU YO*\n\n${name ? `${name}, ou gen` : "Ou gen"} *${balance}*.${coming > 0 ? `\n\n🚚 Gen *${coming.toLocaleString("en-US")}* anplis k ap vini: y ap antre lè ou resevwa kòmand ou.` : ""}\n\n${missing > 0
    ? `🎯 Ou ka itilize yo apati ${minimum}: ou manke *${missing.toLocaleString("en-US")}*.`
    : "✅ Ou ka itilize yo kòm rabè. Sou paj la, ou mete yo nan panye ou; isit la, ekri *REPREZANTAN*."}\n\nOu genyen 1 pou chak RD$100 nan pwodwi, menm si ou achte sou WhatsApp.`,
  refusal: "Dakò 👌 Mèsi paske ou di nou sa.\n\nSi yon jou ou bezwen yon bagay, mwen la 🐾",
  hiddenNumber: "📱 Mwen kontan ou vle achte, men WhatsApp pa montre m nimewo ou, e san li mwen pa ka rezève anyen pou ou.\n\nEkri *NIMEWO TELEFÒN* ou isit la, yon reprezantan ap ede ou.",
  hiddenThanks: "Mèsi! 📱 Mwen bay yon reprezantan nimewo ou. L ap ede ou isit la menm.",
  personAway: "Dakò! Mwen kite mesaj ou pou yon reprezantan 🙋‍♀️. Yo travay *lendi rive vandredi, 8 a. m. rive 6 p. m.*, l ap ekri ou lè l tounen.\n\nMen mwen pa janm dòmi 🤖: si ou vle rezève yon bagay *kounye a*, voye *FOTO* a ak kantite a, oswa ekri *KATALÒG* pou ou chwazi 🛍️",
  back: ["Men mwen! 😎"],
  greet: ["Bonjou ankò! 🤗 Mwen kontan wè ou.", "Ou tounen! 🥳", "Men ou ankò! 😄 Mwen toujou la."],
  help: ["Kijan m ka ede ou? 😊"],

  answerLater: `Mwen pa sèten sou sa 🤔, e mwen pa vle envante.\n\n${keepOrPersonHt}`,
  voice: "Mwen poko ka tande mesaj vwa 🙉. Ekri sa ou bezwen, oswa voye foto atik la ak kantite a.",
  registering: `Mwen pa t ka anrejistre enfòmasyon ou yo 😔. Voye yo ankò talè, m ap eseye ankò.\n\n${keepOrPersonHt}`,
  retry: "Mwen pèdi siyal la yon ti moman! 📡 Tanpri, repete l pou mwen.",
  tooMany: (count) => `Anpil foto! 😅 Mwen okipe premye ${count} yo. Voye lòt yo ankò, n ap kontinye.`,
  several: "Mwen wè plizyè atik nan foto ou a. Voye yon foto pou chak atik ou vle, m ap rezève yo pou ou.",
  unknownPhoto: "Mwen resevwa foto ou a! 📸 Si se yon atik, mwen pa wè l byen: voye yon foto pi pre, oswa ekri non li. Si se yon prèv peman, n ap verifye l.",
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
  photoOrCatalog: `📸 *SE PA SA OU VLE A?*\n\nVoye *FOTO* atik la ak kantite a, m ap rezève l pou ou.\n\n🛍️ Ou pa gen foto? Ekri *KATALÒG* ${catalogHint}`,
  steppedIn: "Mwen menm m ap fè rezèv la pou ou, ou pa bezwen tann 💁‍♀️",
  notFound: (name) => `Mwen chèche${name ? ` ${name}` : ""} tout kote 🔎, nou pa genyen kounye a. Si ou gen yon foto, voye l pou m chèche yon bagay ki sanble ak li.`,
  insteadOf: (name) => `${name ? `Nou pa gen ${name}` : "Nou pa gen sa"} kounye a 🙈, men gade sa yo, yo ka sèvi ou 👇`,
  sendAgain: "Wi, m ap chèche l pou ou! 🔎 Voye foto atik la ankò, m ap montre ou sa ki pi sanble ak li.",
  cancelled: "Dakò, mwen p ap rezève anyen. Si ou renmen yon lòt atik, voye foto li ban mwen.",
  soldOut: (name) => `Ay! ${name} fini pou kounye a 🥲.`,
  willNotify: "Mwen mete l sou lis datant ou: lè li disponib ankò, m ap ekri ou isit la pou m wè si ou vle m rezève l pou ou.",
  returned: (name, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò. Èske ou vle m rezève l pou ou? Di m konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  returnedOptions: (name, options, customer) => `Bon nouvèl, ${customer}! ${name} disponib ankò${options && ` nan: ${options}`}. Èske ou vle m rezève l pou ou? Di m kiyès ak konbyen ou vle.\n\nLi poko rezève, e li ka fini ankò.`,
  unclear: "🤔 *KONBYEN OU VLE?*\n\nMwen pa konprann kantite a. Ekri nimewo a, pa egzanp *2*, m ap rezève l pou ou.",
  howMany: (name) => `Konbyen ${name} ou vle mwen rezève pou ou?`,
  meanwhile: "Pandan w ap tann, m ap voye sa ki disponib yo. Di m si gen youn ki enterese ou.",
  whichOne: (name) => `Kiyès nan ${name} ou vle? M ap voye foto sa ki disponib yo.`,
  whichAndHowMany: (name) => `Nou gen ${name}. M ap voye foto sa ki disponib yo. Kiyès ou vle epi konbyen?`,
  limitReached: (name) => `Ou rive nan maksimòm pou yon kòmand pou ${name}. Èske m montre ou yon lòt bagay?`,
  onlyLeft: (name, left) => `Pou ${name}, se ${left} sèlman ki rete. Konbyen ou vle mwen rezève pou ou?`,
  upTo: (name, left) => `Pou ${name}, mwen ka rezève jiska ${left} anplis pou ou. Konbyen ou vle?`,
  reserved: (lines) => `✅ Mwen rezève pou ou:\n${list(lines.map(({ quantity, name, price }) => `${quantity} × ${name} pou ${price} chak`))}`,
  order: ({ number, units, total, shipping }) => `Rezèvasyon ou Nº ${number} gen ${units} atik, pou ${total}${shipping ? ` ak livrezon ${shipping} ladan l` : ""}.`,
  goesWith: [(name) => `🧩 Gade sa ki mache byen ak ${name}:`],
  hot: [(name) => `🔥 Ou gen bon gou! ${name} ap vann tankou pen cho: se youn nan sa ki pi vann nan boutik la.`],
  fewLeft: (name, left) => `⏳ ${name}: se sèlman ${left} ki rete.`,
  hurry: "Pwofite! Si ou vle plis, di m sa anvan l fini 🏃‍♀️",
  tookLast: (name) => `🏆 Ou pran dènye ${name} ki te rete a! Ou rive jis alè.`,
  done: (order, until) => `✅ *TOUT BAGAY PARE POU JODI A!*\n\n${order ? `Rezèvasyon ou *N.º ${order.number}* rete sere: ${order.units} atik, ${order.total}${until ? `. M ap kenbe l pou ou jiska *${until}*` : ""} 📅\n\n🚚 Lè ou vle resevwa l, ekri *FINI KÒMAND*.\n\n` : ""}Mèsi paske ou chwazi Winkel 🤗. Lè ou tounen, ekri m epi m ap ede ou ak plezi.`,
  finalize: ({ number, units, total }) =>
    `Men fakti rezèvasyon ou Nº ${number}: ${units} atik, pou ${total}.\n\nVerifye si tout bagay an lòd 👀`,
  askConfirm: (total) => `🚨 *ÈSKE OU KONFIME KÒMAND OU?* 🚨\n\n🧾 Total: *${total}*\n\n✅ Ekri *WI* epi m ap konfime l\n\n✂️ Ekri *RETIRE* ak non an, si gen yon bagay ou pa vle\n\n❌ Ekri *NON* epi m ap kite l rezève`,
  totalChanged: "⚠️ Total kòmand ou chanje. Gade l ankò anvan ou konfime l.",
  confirmLater: "👌 Pa gen prese! Mwen pa konfime l: rezèvasyon ou toujou la. Lè ou pare, ekri *FINALIZE KÒMAND MWEN*.",
  confirmed: (number, total) => `✅ *KÒMAND OU KONFIME!* 🎉\n\nKòmand ou Nº ${number}, pou ${total}, deja ap prepare.`,
  sendPlace: (link, known) => known
    ? `📍 *KOTE OU YE*\n\nNou deja gen yon kote pou ou. Si w ap resevwa l yon lòt kote, voye nouvo a isit la:\n\n👉 ${link}`
    : `📍 *KI KOTE OU PRAL RESEVWA L?*\n\nVoye kote a ban nou ak lyen sa a:\n\n👉 ${link}\n\n⏰ Ou pa la kounye a? Kenbe mesaj sa a epi voye l lè ou rive, anvan kòmand ou soti. Ou ka make kote a sou kat la tou.`,
  confirmFailed: "😔 *MWEN POKO KA KONFIME L*\n\nRezèvasyon ou toujou la. Ekri *FINALIZE KÒMAND MWEN* nan yon ti moman, m ap eseye ankò.",
  confirmBlocked: "😔 *MWEN PA KA KONFIME KÒMAND OU*\n\nMwen deja avize yon reprezantan pou l gade sa avè w.",
  detail: ({ number, units, total }, lines) =>
    `Men sa ou gen nan rezèvasyon ou Nº ${number}: ${units} atik, pou ${total}. 📋${lines.length ? `\n\n${list(lines)}` : ""}\n\nSi ou vle ajoute lòt bagay, voye foto li ban mwen. Lè ou vle finalize kòmand ou, di m sa.`,
  nothing: "Kounye a ou pa gen anyen ki rezève 👀. Voye foto atik ou renmen an ak kantite a, epi n ap kòmanse.",
  change: "🤔 *KISA OU VLE CHANJE?*\n\nMwen pa byen konprann sa ou vle fè ak rezèvasyon ou.\n\n✂️ Ekri *RETIRE* ak non atik la\n\n❌ Ekri *ANILE TOUT*\n\n📋 Ekri *MONTRE REZEVASYON MWEN*",
  changeWhich: (lines) => `Men sa ou gen ki rezève:\n${lines.map((line, index) => `*${index + 1}.* ${line}`).join("\n")}\n\n🤔 *KIYÈS POU M CHANJE?*\n\n✂️ Ekri *RETIRE* ak nimewo a oswa non an\n\n🔢 Oswa non an ak konbyen pou m kite`,
  changeNew: (name) => `Dakò! 🔄 Ak kiyès pou m chanje? M ap retire ${name} lè ou di m. Ekri non sa ou vle a, oswa voye foto li.`,
  changeAll: "🚨 *OU SÈTEN OU VLE ANILE TOUT REZÈVASYON OU?* 🚨\n\n✅ Ekri *WI* epi m ap anile l\n\n❌ Ekri *NON* epi m ap kite l konsa",
  changed: (removed, added) => `✅ Sa fèt! 🎉${removed.length ? ` Mwen retire:\n${list(removed)}` : ""}${added.length ? `${removed.length ? "\n\nEpi mwen rezève:" : " Mwen rezève:"}\n${list(added)}` : ""}`,
  leftWith: (left) => `ou rete ak ${left}`,
  emptied: "Ou pa gen anyen ki rezève ankò 🧹. Lè ou wè yon lòt atik ou renmen, voye foto li ak kantite a.",
  unchanged: "Se poutèt sa mwen kite rezèvasyon ou jan l te ye a. Ki lòt bagay pou m chanje?",
  mostOf: (name, left) => `Pou ${name}, ou ka pran jiska ${left}.`,
  kept: "Dakò! 👌 Rezèvasyon ou rete jan l te ye a.",
  same: "Se konsa rezèvasyon ou ye deja 😉.",
  deposit: `Ou te deja peye yon avans, kidonk mwen pa ka retire anyen ladan l 🙏.\n\n${keepOrPersonHt}`,
  orderAsk: (order, gone) => `Mwen resevwa kòmand ou a! 🛒\n\n${order}${gone.length ? `\n\nPa gen ase nan sa yo, mwen ajiste yo:\n${list(gone)}` : ""}`,
  orderAskAll: "🛑 *ÈSKE TOUT ENTERESE OU?* 🛑\n\n✅ Ekri *WI* si ou vle tout\n\n✂️ Ekri *RETIRE* si ou vle retire youn\n\n❌ Ekri *ANILE* si ou pa vle l ankò",
  orderAskSure: "🚨 *OU SÈTEN OU VLE L KONSA?* 🚨\n\n✅ Ekri *WI* epi m ap rezève l\n\n✂️ Ekri *RETIRE* si ou vle retire yon lòt bagay\n\n❌ Ekri *ANILE* si ou pa vle l ankò",
  orderAskWhich: "✂️ *KIYÈS OU VLE RETIRE?*\n\nEkri *nimewo* li nan lis la, oswa yon mo nan non an. Ou ka mete plizyè.",
  orderWhichOf: (names) => `🤔 *KIYÈS NAN SA YO OU VLE RETIRE?*\n\n${names.map(([number, name]) => `*${number}.* ${name}`).join("\n")}\n\n👉 Ekri *nimewo* a, oswa *TOUT*`,
  orderHowMany: (name, quantity) => `🤔 *KONBYEN OU VLE RETIRE?*\n\nOu gen *${quantity}* ${name}.\n\n👉 Ekri *${quantity}* pou retire tout\n\n👉 Ekri *1* pou retire youn sèlman`,
  orderTook: (changes) => `✅ *SA FÈT*\n${list(changes)}`,
  orderUnclear: (question) => `🤔 *MWEN PA BYEN KONPRANN*\n\n${question || "Kisa ou vle di? Di m sa yon lòt jan."}`,
  orderAskCancel: "🚨 *OU SÈTEN OU VLE ANILE KÒMAND LAN?* 🚨\n\n✅ Ekri *WI* epi m ap anile l\n\n❌ Ekri *NON* epi m ap kite l konsa",
  changeSure: (names) => `🚨 *OU SÈTEN OU VLE M RETIRE SA?* 🚨\n\n${list(names)}\n\n✅ Ekri *WI* epi m ap retire l\n\n❌ Ekri *NON* epi m ap kite l konsa`,
  orderNotYet: (order) => `📋 Men kòmand ou a. *Li poko rezève*:\n\n${order}`,
  cancelledAll: "❌ *REZÈVASYON ANILE*\n\nOu pa gen anyen ki rezève ankò 👌.",
  placeFailed: "😔 *MWEN PA T KA REZÈVE L TOUJOU*\n\nKòmand ou a toujou la. Ekri *WI* talè, m ap eseye ankò.",
  goOn: "Trè byen! Mwen la avèk ou 🤗\n\n🛍️ Voye *foto* atik la, oswa ekri *sa w ap chèche*.\n\n📖 Ekri *KATALÒG* epi m ap voye tout sa ki disponib ba ou.",
  catalog: (name, link, view) => `Bonjou${name ? `, ${name}` : ""}! 👋 Men katalòg *Winkel* la, ak tout sa ki disponib kounye a pou rezève 🛍️\n\n👉 ${link}\n\n📸 Sere foto ou renmen yo, oswa mete yo nan estati WhatsApp ou.\n✅ Chwazi sa ou vle epi peze *Enviar mi pedido*.\n\n${view === "siempre" ? "💰 Kòm ou deja kliyan Winkel, pri yo soti *an gwo* pou ou." : `${view === "mayor" ? "💰 Kòm ou deja kliyan Winkel, ou wè pri *an gwo* yo touswit. Yo aplike apati *6 atik*, diferan oswa menm bagay." : "💰 Pri ou wè yo se *an detay*. Pou achte *an gwo*, chwazi *6 atik*, diferan oswa menm bagay, epi pri yo chanje poukont yo."}\n📅 Ou poko gen tout? Rezève yon pati epi konplete l pita.`}`,
  nextSteps: (hasOrder) => `👇 *ÈSKE SE TOUT POU JODI A?*\n\n✅ Ekri *SE TOUT* si ou fini${hasOrder ? ": m ap sere rezèvasyon ou" : ""}\n\n*Oswa si ou vle fè lòt bagay:*\n\n🛍️ Ekri *KONTINYE* pou rezève plis avèk mwen\n\n📖 Ekri *KATALÒG* pou wè tout sa ki genyen${hasOrder ? "\n\n📋 Ekri *MONTRE REZEVASYON MWEN*\n\n🚚 Ekri *FINI KÒMAND* pou nou voye l ba ou\n\n❌ Ekri *ANILE TOUT*" : ""}\n\n🙋‍♀️ Ekri *REPREZANTAN* si ou pito yon moun`,
  orderSure: (count) => `Pafè! 👌 Se ${count}.`,
  orderChanged: (changes, order) => `✅ Sa fèt:\n${list(changes)}\n\nMen kòmand ou kounye a:\n\n${order}`,
  orderRemoved: (name) => `Mwen retire ${name}`,
  orderNow: (name, quantity) => `${name}: kounye a ${quantity}`,
  orderAgain: (order) => `Kòmand ou a toujou ap tann 🛒\n\n${order}`,
  orderReminder: "🛒 *KÒMAND OU A TOUJOU AP TANN*\n\n✅ Ekri *WI* si tout enterese ou\n\n✂️ Ekri *RETIRE* si ou vle retire youn\n\n❌ Ekri *ANILE* si ou pa vle l ankò",
  orderTotal: (total, rate) => rate === "wholesale" ? `*Total an gwo: ${total}*` : `*Total an detay: ${total}*${rate === "maybe" ? "\nOu gen 6 oswa plis: li ka soti nan pri an gwo. M ap ba ou total final la lè m rezève l." : ""}`,
  orderLine: (number, name, quantity, amount) => `*${number}.* ${name}\n     Kantite: ${quantity}${amount && ` · ${amount}`}`,
  orderCount: (units, total, wholesale) => `${units} atik${total ? `, pou ${total} an ${wholesale ? "gwo" : "detay"}` : ""}`,
  orderGone: "Ay! Sa ou te chwazi a fèk fini 🥲. Louvri katalòg la ankò pou wè sa ki genyen kounye a, oswa di m sa w ap chèche.",
  orderCancelled: "❌ *KÒMAND ANILE*\n\nPa gen pwoblèm! Mwen pa rezève anyen nan kòmand sa a 👌.",
  orderNotPlaced: (names) => `Mwen pa t ka rezève sa yo, paske pa gen ase ankò:\n${list(names)}`,
  bulk: (units, missing, days, told) => told
    ? `${bulkMark} Ou gen ${units} atik: ak *${missing} anplis* li soti nan *pri an gwo*, pi bon mache.`
    : `${bulkMark} *AK 6 ATIK LI PI BON MACHE!*\n\nNan premye acha ou, si ou pran *6 atik*, diferan oswa menm bagay, ou jwenn *pri an gwo*. Ou gen ${units}: ou manke *${missing}*.\n\n📅 Si ou vle, rezève sa ou genyen epi konplete l pita: m ap sere l pou ou jiska ${days} jou.\n\n🛒 Sinon, ou ka achte konsa tou, an detay.`,
  orderNext: (days) => `M ap sere l pou ou jiska *${days} jou* ⏳`,
  orderRegister: (isNew) => `Trè byen! 🎉 Kòmand ou a konfime. ${isNew ? "Se anrejistre ou sèlman ki manke" : "Se konplete enfòmasyon ou yo sèlman ki manke"}, epi m ap rezève l touswit.`,
  helpNew: `Di m: èske ou se machann oswa se pou tèt ou? ${kindMark}`,
  known: (name) => `Kontan wè ou, ${softName(name)}!`,
  askKind: `Èske ou se machann oswa se pou tèt ou? ${kindMark}`,
  forSale: `Pafè! 🙌 Pou ou jwenn pri an gwo, premye acha ou dwe gen 6 atik: yo ka diferan oswa menm bagay. ${wholesaleMark}\n\nApre premye acha sa a, menm yon sèl atik ap soti nan pri an gwo pou ou.`,
  forSelf: "Pafè! 🙌 M ap ede ou ak anpil plezi.",
  askData: (field, { isNew, first, again, province, options }) => {
    const question = { Nombre: "Ki *NON* ou?", Apellido: "Epi ki *SIYATI* ou?", Provincia: "Nan ki *PWOVENS* ou rete?", Municipio: `Nan ki *MINISIPALITE*${province ? ` nan ${province}` : ""} ou rete?`, Sector: "Nan ki *SEKTÈ* oswa katye ou rete?", Dirección: "Ki *ADRÈS* ou? Mete lari a, nimewo a ak yon referans." }[field];
    const before = first ? isNew ? "M ap poze ou kèk kesyon pou m anrejistre ou nan sistèm nan. Li rapid epi li gratis, youn apre lòt 😊\n\n" : "Pou m ka rezève pou ou, fòk mwen konplete enfòmasyon ou yo. M ap mande ou yo youn apre lòt 😊\n\n"
      : again ? "Mwen pa byen konprann 🙈. Di m sèlman enfòmasyon sa a, tanpri.\n\n" : "Mèsi! ";
    return `${before}${dataMark} ${question}${again && options?.length ? `\n\nLi ka: ${options.join(", ")}.` : ""}`;
  },
  askPlace: (field, name, of) => `${dataMark} *${askedWords[field][1]}*: èske ou te vle di *${name}*${of ? `, nan ${of}` : ""}? 🤔\n\nReponn *wi*, oswa ekri kijan li rele.`,
  placeList: (field, options, of) => listParts(`Mwen pa byen konprann 🙈, men m ap ede ou.\n\n${dataMark} *${askedWords[field][1]}*: men lis la${of ? ` pou ${of}` : ""}. Reponn ak *nimewo* a oswa non an:`, options, field === "Sector" ? "Ou pa wè pa ou a? Ekri kijan yo rele l, m ap note l konsa ✍️" : ""),
  placeAgain: (field) => `${dataMark} *${askedWords[field][1]}*: mwen pa jwenn sa a 🙈. Chèche pa ou a nan lis mwen te voye a 👆 epi ekri *nimewo* li.`,
  fixSignup: (details) => `Dakò! Di m sa ki pa bon an ak jan li dwe ye, pa egzanp: «sektè mwen se Centro» ✍️${details.length > 0 ? `\n\nMen sa mwen note deja:\n${list(details)}` : ""}`,
  registered: (name, code, details, isNew) => `✅ Sa fèt, ${name}! Mwen ${isNew ? "anrejistre ou" : "mete enfòmasyon ou yo ajou"} nan sistèm nan 🎉\n\nKòd kliyan ou se *${code}*.\n\nMen enfòmasyon mwen sere yo:\n${list(details)}\n\nSi gen yon bagay ki pa bon oswa ou vle chanje l, di m epi m ap korije l mwen menm ✍️`,
  askWhichData: (details) => `${editMark} Ki *ENFÒMASYON* ou vle korije?\n\nMen sa mwen sere:\n${list(details)}`,
  askNewData: (field, { again, province, options }) => `${again ? "Mwen pa byen konprann 🙈.\n\n" : ""}${editMark} ${{ Nombre: "Ki *NON* ki kòrèk la?", Apellido: "Ki *SIYATI* ki kòrèk la?", Provincia: "Ki *PWOVENS* ki kòrèk la?", Municipio: `Ki *MINISIPALITE* ki kòrèk la${province ? `, nan ${province}` : ""}?`, Sector: "Ki *SEKTÈ* oswa katye ki kòrèk la?", Dirección: "Ki *ADRÈS* ki kòrèk la? Mete lari a, nimewo a ak yon referans." }[field]}${again && options?.length ? `\n\nLi ka: ${options.join(", ")}.` : ""}`,
  dataChanged: (details, more) => `✅ *KORIJE!* Mwen chanje l nan sistèm nan:\n${list(details)}${more ? "" : "\n\nGen lòt bagay pou korije? Di m isit la 😊"}`,
  dataSame: (details) => `✅ Se konsa mwen gen l:\n${list(details)}\n\nSi gen yon bagay ki diferan, ekri m enfòmasyon an jan li dwe ye a.`,
  dataFailed: `Mwen pa t ka sere chanjman an 😔. Ekri m li ankò talè.\n\n${keepOrPersonHt}`,
  howItWorks: (days) => `Pou fè rezèvasyon avèk mwen:\n\n1️⃣ Voye foto atik la, oswa ekri sa w ap chèche.\n2️⃣ Di m kantite a ak koulè a, desen an oswa gwosè a. Pa egzanp: «3 wouj».\n3️⃣ M ap sere l pou ou jiska ${days} jou. Lè ou vle resevwa l, ekri «fini kòmand».\n\n✍️ Tout bagay fèt alekri: mwen pa ka tande mesaj vwa. Si ou pito yon moun, ekri «reprezantan».`,
  whatInterests: "Ki atik ki enterese ou? Voye l epi n ap kòmanse 😍",
  alreadyLikes: (names) => `Mwen deja note sa ou te renmen 😍:\n${list(names)}\n\nDi m konbyen ou vle${names.length > 1 ? " nan chak" : ""} ak ki koulè oswa desen, epi m ap rezève l pou ou.`,
  firstRegister: (names, isNew) => `Ou gen bon je! 😍 Mwen note ou enterese nan ${names.join(", ")}. ${isNew ? "Pou m rezève l, fòk mwen anrejistre ou anvan" : "M ap rezève l depi enfòmasyon ou yo konplè"}.`,
  refused: "Pa gen pwoblèm! 😊 Ekri «reprezantan» epi yon reprezantan ap kontakte ou pi vit posib pou ede ou.\n\nSi ou chanje lide, mwen la pou ede ou.",
};

/** Lo último que preguntó Winky fue qué cambiar del apartado. */
export const asksChange = (text: string) => /[lt]e cambio\?|pou m chanje\?/i.test(text);
/** Lo último que preguntó Winky fue si quiere ver más opciones. */
export const asksMore = (text: string) => /¿Quieres? ver más\?|Èske ou vle wè lòt\?/.test(text);
/** Ya se le preguntó si de verdad lo quiere cancelar todo. */
export const asksCancelAll = (text: string) => /CANCELO TODO TU APARTADO\?|ANILE TOUT REZÈVASYON OU\?/.test(text);
export const assistantTexts = (language: Language) => language === "ht" ? ht : es;
export type { DataField };
/** Qué dato del cliente pregunta ese mensaje de Winky. */
export const askedField = (text: string) => dataFields.find((field) => askedWords[field].some((word) => text.includes(`*${word}*`)));
/** Le preguntó si eso es todo por hoy. */
export const asksDone = (text: string) => /ESO ES TODO POR HOY\?|SE TOUT POU JODI A\?/.test(text);
/** Le preguntó si confirma su apartado. */
export const asksConfirm = (text: string) => /CONFIRMAS TU PEDIDO\?|KONFIME KÒMAND OU\?/.test(text);
/** Le preguntó si está seguro de quitar algo que ya tiene apartado. */
export const asksRemove = (text: string) => /QUE TE QUITO ESTO\?|OU VLE M RETIRE SA\?/.test(text);
/** Le preguntó cuál de varios artículos quiere retirar, o cuántas unidades. */
export const asksWhichOf = (text: string) => /DE ESTOS QUIERES RETIRAR\?|NAN SA YO OU VLE RETIRE\?/.test(text);
export const asksHowMany = (text: string) => /CUÁNTAS QUIERES RETIRAR\?|KONBYEN OU VLE RETIRE\?/.test(text);
