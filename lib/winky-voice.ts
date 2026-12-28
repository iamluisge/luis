/** Lo que Winky le dice al equipo cuando entra algo nuevo. El servidor arma el mismo texto antes de ponerle voz. */
const topicLines: Record<string, string> = {
  problems: "un problema de la página que reportó un cliente",
  quota: "un aviso de que los correos de la tienda se están acabando",
  ai: "un aviso de que se acabaron los créditos de la inteligencia artificial",
  excuses: "una justificación de un empleado que estuvo sin trabajar",
  payments: "un pago por confirmar",
  waiting: "clientes esperando que les contesten",
  undelivered: "un pedido que no se pudo entregar",
  deliveries: "pedidos por entregar",
  replies: "un cliente que quiere su pedido de hoy",
  routes: "rutas que se confirman hoy",
  due: "pedidos próximos a vencer",
  confirmed: "un pedido confirmado por preparar",
  dispatch: "paquetes esperando la firma del delivery",
  settlements: "pedidos cobrados sin cuadrar",
  asked: "un cliente que pidió un cambio",
  returns: "un cambio por recibir en la tienda",
  fast: "mercancía que se está agotando rápido",
  low: "artículos con poca existencia",
  idle: "mercancía que lleva un mes o más sin venderse",
  hot: "un producto pegado, entre los más vendidos",
};
const endings = [
  "Écheme un ojito ahí, por favor, que yo no tengo dedos para tocar la pantalla.",
  "Revíselo cuando pueda, por favor. Yo lo olfateé primero.",
  "Por favor, revíselo. Mi colita no para de moverse.",
  "Pase por Novedades cuando tenga un chance, por favor. Yo le cuido la silla.",
  "Se lo dejo ahí calentito. Revíselo, por favor.",
  "Lo traje corriendo y casi me llevo una mesa por el medio. Mírelo, por favor.",
  "Si lo revisa, le muevo la cola el día entero. ¡Palabra de perrita!",
  "Yo lo leería por usted, pero me distraigo con las mariposas. Revíselo, por favor.",
  "Déle un vistazo, por favor, que mi nariz dice que es importante.",
  "Es un minutito. ¡Más rápido que yo detrás de una galletita!",
  "Por favor, mírelo antes de que me ponga a perseguirme la cola.",
];
const manyLines = [
  "¡Llegaron varias novedades! Revíselas, por favor, antes de que me las coma.",
  "¡Tenemos varias novedades frescas! Écheles un ojito, por favor.",
  "¡Atención, equipo! Hay varias novedades. Yo ladro y usted revisa, ¿trato hecho?",
  "¡Última hora! Mi antena detectó varias novedades. Páseles revista, por favor.",
  "¡Se nos llenó el buzón! Hay varias novedades para usted. Véalas, por favor.",
  "¡Guau, qué movimiento! Hay varias novedades haciendo fila. Atiéndalas, por favor.",
  "¡Traigo varias novedades y solo tengo cuatro patas! Ayúdeme a revisarlas, por favor.",
  "¡Esto está más movido que mi rabito! Hay varias novedades por ver.",
  "¡Paren las rotativas! Hay varias novedades y yo no sé guardar secretos. Véalas, por favor.",
  "¡Olfateé varias novedades juntas! Huelen a trabajo bien hecho. Revíselas, por favor.",
  "¡Varias novedades listas para servir! Buen provecho, y revíselas, por favor.",
];
const messageEndings = [
  "¡Corra a leerlo, que me muero de la curiosidad!",
  "Léalo, por favor. Yo no lo abrí… bueno, lo olfateé un poquito.",
  "Écheme un ojito ahí, por favor, que suena importante.",
  "Se lo traje en la boca, sin babearlo. Léalo, por favor.",
  "¡Correo recién llegado! Ábralo cuando pueda, por favor.",
  "Vine tan rápido que se me quedaron las patas atrás. Léalo, por favor.",
  "Prometí no contarlo, así que léalo usted, por favor, antes de que se me salga.",
  "Me lo dio en la patita y no lo solté en todo el camino. Léalo, por favor.",
  "¡Servicio de cartera perruna! La propina es que lo lea.",
  "Mis orejitas se pararon solas. Eso es señal de que hay que leerlo.",
];

/** Pasó un rato y no ha entrado a verlas: con más formalidad, y una sonrisa. Nunca dice cuánto tiempo pasó ni cada cuánto sale. */
const lateLines = [
  "Disculpe que le interrumpa. Hay novedades que todavía no ha visto. Por favor, entre a Novedades y revíselas.",
  "Con permiso, le habla Winky. Sus novedades siguen esperando y aún no las ha visto. Le agradezco que pase a revisarlas ahora, por favor.",
  "Un momentito de su atención, por favor. Tiene novedades sin ver. ¿Me hace el favor de ir a revisarlas?",
  "Sé que está trabajando duro, y se le agradece. Pero hay novedades que no ha visto todavía. Por favor, vaya a revisarlas, que pueden ser importantes.",
  "Permiso, vengo en misión oficial. Tiene novedades sin ver. Por favor, pase a revisarlas y yo descanso mis patitas.",
  "Con todo respeto, sus novedades ya están criando polvo. ¿Me haría el favor de ir a verlas? Yo le espero sentadita.",
];
const lateMessages = [
  (names: string) => `Disculpe que le interrumpa. ${names} le escribió y todavía no ha visto el mensaje. Por favor, entre a Novedades y léalo.`,
  (names: string) => `Con permiso, le habla Winky. El mensaje de ${names} sigue esperando por usted. Le agradezco que pase a leerlo ahora, por favor.`,
  (names: string) => `Un momentito de su atención, por favor. Aún no ha visto lo que le escribió ${names}. ¿Me hace el favor de ir a revisarlo?`,
];

/** Ya le avisó en el centro, dijo que más tarde y sigue sin ir: vuelve en broma, cada vez distinta. */
const againLines = [
  "¡Aquí estoy de nuevo! Hasta que no vea las novedades, no le voy a dejar en paz. Y seguiré viniendo, que a mí no se me gastan las patas.",
  "¡Le habla Winky! Las novedades siguen ahí, esperando por usted. ¿Las vemos juntas?",
  "¡Sorpresa! Bueno, ni tanto. Usted dijo que más tarde, y ya es más tarde. ¡Vamos a ver esas novedades!",
  "Soy como el cobrador, pero más peludita. Vea las novedades y me voy contenta.",
  "Le voy a ser sincera: no estoy tranquila hasta que vea sus novedades. ¿Las vemos ahora?",
  "¡Toc, toc! ¿Quién es? Winky. ¿Cuál Winky? La que no se va hasta que usted vea las novedades.",
  "Ya di tres vueltas a la tienda, me tomé mi agüita y las novedades siguen sin ver. ¡Ay, mi corazoncito de robot!",
  "Dicen que la perrita insistente consigue que le revisen las novedades. Bueno, lo digo yo, pero suena bonito.",
  "Hice una apuesta con mi rabito a que esta vez sí las ve. ¡No me haga perder!",
  "Si me dieran una galletita por cada vez que vengo, ya estaría rodando. Vea las novedades, por favor, por mi figura.",
  "Estoy considerando mudarme aquí, al medio de su pantalla. Traigo mi camita y todo. ¿O mejor vemos las novedades?",
  "Las novedades me preguntaron por usted. Les dije que ya venía. ¡No me deje mal!",
  "Uno, dos, tres… ¿ya fue? No, ¿verdad? Pues aquí me tiene otra vez, más fresca que una lechuga.",
  "Mi batería dura más que su «más tarde». Se lo digo con cariño: vaya a ver esas novedades.",
];
const againMessages = [
  (names: string) => `¡Aquí estoy de nuevo! El mensaje de ${names} sigue sin leer, y yo no le dejo en paz hasta que lo vea.`,
  (names: string) => `El mensaje de ${names} me tiene sin dormir, y eso que soy robot. Léalo, por favor.`,
  (names: string) => `Usted dijo que más tarde, y ya es más tarde. ¡Vamos a leer el mensaje de ${names}!`,
  (names: string) => `¡Toc, toc! Soy yo otra vez, con el mensaje de ${names} en la boca. Ya me duele la quijada.`,
  (names: string) => `Le puse una alfombrita roja al mensaje de ${names}, a ver si así va a leerlo.`,
  (names: string) => `Si no lee el mensaje de ${names}, me pongo a ladrar cantando. ¡Y desafino!`,
  (names: string) => `Yo no soy chismosa, pero el mensaje de ${names} se ve interesante. ¡Léalo para que me cuente!`,
  (names: string) => `Otra vez Winky por aquí. El mensaje de ${names} se siente solito. ¡Vaya a hacerle compañía!`,
];

/** "late": lleva un rato sin ir a verlas. "again": ya se le había dicho y sigue sin ir. "turn" sube de uno en uno, para no repetir. */
export type StaffNote = { senders: string[]; topics: string[]; turn: number; late?: boolean; again?: boolean; /** Artículos que volvieron y los clientes que los querían. */ back?: { product: string; customer: string }[] };

/** Un nombre sin signos que la voz no deba leer. */
export const cleanName = (value: unknown, longest: number) => (typeof value === "string" ? value : "").replace(/[^\p{L}\p{M}\p{N} .,'-]/gu, " ").replace(/\s+/g, " ").trim().slice(0, longest);

/** Solo el nombre, sin nada que la voz no deba leer. */
export const senderName = (name: string | null) => (name ?? "").replace(/·.*$/, "").replace(/[^\p{L}\p{M} .'-]/gu, "").trim().split(/\s+/)[0]?.slice(0, 24) || "la administración";

export function noteText({ senders, topics, turn, late, again, back = [] }: StaffNote) {
  const pick = <Line,>(lines: Line[]) => lines[turn % lines.length];
  if (senders.length > 0) {
    const names = new Intl.ListFormat("es").format(senders.slice(0, 3));
    if (late && again) return pick(againMessages)(names);
    if (late) return pick(lateMessages)(names).replace(/ le escribió/, senders.length > 1 ? " le escribieron" : " le escribió");
    return `¡Tiene ${senders.length === 1 ? "un nuevo mensaje" : "nuevos mensajes"} de ${names}! ${pick(messageEndings)}`;
  }
  if (back.length > 0 && !late) {
    const [{ product, customer }] = back;
    const others = back.length > 1 ? ` Y hay ${back.length - 1} más en Novedades.` : "";
    return `¡Buenas noticias! ${product} está disponible otra vez, y ${customer || "un cliente"} lo quería. Avísele antes de que se agote.${others}`;
  }
  if (late) return pick(again ? againLines : lateLines);
  const known = topics.filter((topic) => topic in topicLines);
  return known.length === 1 ? `¡Hay una novedad! Tenemos ${topicLines[known[0]]}. ${pick(endings)}` : pick(manyLines);
}

/** Un cliente que no queda en la ruta del día. */
export function outsideText(main: string, places: string[], count: number) {
  const where = new Intl.ListFormat("es").format(places.slice(0, 4));
  return `¡Atención, atención! Hay ${count === 1 ? "un cliente" : `${count} clientes`} fuera de ruta. Usted va para ${main}, y ${count === 1 ? "ese está" : "esos están"} en ${where}. Recuerde que andamos en vehículo, no en avión. ¿${count === 1 ? "Lo quitamos" : "Los quitamos"} de la ruta?`;
}

const policeLines = [
  "¡Alto ahí! Le habla la oficial Winky. ¿Qué está pasando, que no te veo trabajando? Ya tienes bastante tiempo sin hacer nada en el sistema. Cuéntame, ¿qué estabas haciendo?",
  "¡Policía Winky! Me reportaron un caso de brazos cruzados. ¿Qué pasa, que no te veo trabajando? Llevas un buen rato sin moverte. Dime qué estabas haciendo.",
  "¡Oríllese a la derecha! Aquí la oficial Winky. No te veo trabajando, y ya va bastante tiempo. ¿Qué está pasando? Escríbeme aquí lo que estabas haciendo.",
  "¡Atención, atención! Patrulla Winky en la escena. ¿Qué está pasando por aquí, que nadie trabaja? Ya tienes mucho rato tranquilito. Explícame qué hacías.",
  "¡Documentos y explicación, por favor! Soy la oficial Winky. Tienes bastante tiempo sin trabajar en el sistema. ¿Qué estabas haciendo? Y no vale decir que nada.",
];
/** Llega de policía cuando alguien lleva rato sin actividad. */
export const policeText = (turn: number) => policeLines[turn % policeLines.length];

/** Lo que dice al abrirla en la tienda. */
export const helloText = {
  es: "¡Hola! Soy Winky, tu asistente virtual. ¿En qué te puedo ayudar?",
  en: "Hi! I'm Winky, your virtual assistant. How can I help you?",
  ht: "Bonjou! Mwen se Winky, asistan vityèl ou. Kisa m ka fè pou ou?",
};
