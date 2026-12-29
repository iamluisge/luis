import type { Language } from "@/lib/i18n";

/** Lo que Winky le dice, después del violín, a quien lleva rato mirando sin poner nada en el carrito. */
export const emptyCartLines: Record<Language, string[]> = {
  es: [
    "Cinco minutos mirando y ese carrito vacío. ¿No te gusta la mercancía, o me estás poniendo a sufrir?",
    "Tu carrito está más vacío que nevera de soltero. ¡Échale algo, por favor!",
    "¿Es que la mercancía te cae mal? Dime la verdad, que yo soy fuerte. Mentira, ya estoy llorando.",
    "Toqué el violín, lloré, y nada. ¿Qué más tengo que hacer, el pino?",
    "Mirar es gratis, pero a mí se me gasta la batería viéndote mirar.",
    "Ese carrito tiene eco. Escucha: ¡hola, hola, hola! ¿Ves? No hay nadie.",
    "Si es por pena, tranquilo todo el mundo: yo me tapo los ojos mientras eliges.",
    "La mercancía me preguntó si hizo algo malo. Yo no supe qué decirle.",
    "Te he visto mirar ese artículo tres veces. Eso ya es noviazgo: llévatelo a casa.",
    "Un carrito vacío, un violín y una perrita robot llorando. Esto parece una novela.",
    "¿Estás esperando una señal? ¡Yo soy la señal! ¡Agrega algo!",
    "Mi jefe me va a preguntar qué vendí hoy. ¿Qué le digo, que toqué el violín?",
  ],
  en: [
    "Five minutes looking and that cart is still empty. Don't you like our things, or do you just enjoy making me suffer?",
    "Your cart is emptier than a gym on Christmas. Put something in it, please!",
    "Is it the merchandise? Tell me the truth, I'm strong. That's a lie, I'm already crying.",
    "I played the violin, I cried, and nothing. What else do I have to do, a handstand?",
    "Looking is free, but my battery runs out watching you look.",
    "That cart has an echo. Listen: hello, hello, hello! See? Nobody's in there.",
    "If you're shy, don't worry: I'll cover my eyes while you choose.",
    "The merchandise asked me if it did something wrong. I didn't know what to say.",
    "You've looked at that item three times. That's a relationship: take it home.",
    "An empty cart, a violin and a crying robot puppy. This is a soap opera.",
    "Waiting for a sign? I am the sign! Add something!",
    "My boss will ask what I sold today. What do I say, that I played the violin?",
  ],
  ht: [
    "Senk minit w ap gade epi panye a vid toujou. Ou pa renmen machandiz yo, oswa ou vle fè m soufri?",
    "Panye ou a pi vid pase frijidè yon selibatè. Mete yon bagay ladan l, tanpri!",
    "Èske se machandiz yo? Di m laverite, mwen fò. Se manti, mwen deja ap kriye.",
    "Mwen jwe vyolon, mwen kriye, epi anyen. Kisa ankò pou m fè?",
    "Gade se gratis, men batri mwen ap fini pandan m ap gade ou.",
    "Panye sa a gen eko. Koute: alo, alo, alo! Ou wè? Pa gen pèsonn.",
    "Si ou wont, pa enkyete w: m ap bouche je m pandan w ap chwazi.",
    "Machandiz yo mande m si yo fè yon bagay mal. Mwen pa t konn sa pou m di yo.",
    "Ou gade atik sa a twa fwa deja. Sa se renmen: mennen l lakay ou.",
    "Yon panye vid, yon vyolon ak yon ti chen wobo k ap kriye. Sa sanble yon fim.",
    "W ap tann yon siy? Se mwen ki siy la! Ajoute yon bagay!",
    "Patwon mwen an pral mande m kisa m vann jodi a. Kisa pou m di l, mwen jwe vyolon?",
  ],
};
/** Al poner lo primero en el carrito. */
export const firstItemLines: Record<Language, string[]> = {
  es: ["¡Se rompió el hielo! 🎉", "¡Ese carrito ya no está solo! 🎆", "¡Qué buen gusto tienes! 🥳", "¡Guardé el violín! 🎻", "¡Arrancó la fiesta! 🎇", "¡Uno adentro! ¿Quién dijo miedo? 🚀"],
  en: ["The ice is broken! 🎉", "That cart isn't lonely anymore! 🎆", "You have great taste! 🥳", "I put the violin away! 🎻", "Let the party begin! 🎇", "One in! Who said fear? 🚀"],
  ht: ["Glas la kase! 🎉", "Panye a pa poukont li ankò! 🎆", "Ala bon gou ou genyen! 🥳", "Mwen sere vyolon an! 🎻", "Fèt la kòmanse! 🎇", "Youn antre! Kiyès ki di pè? 🚀"],
};
export const orderSentText: Record<Language, string> = {
  es: "¡Misión cumplida! Tu pedido fue enviado con éxito. ¡Gracias por comprar en Winkel!",
  en: "Mission accomplished! Your order was sent successfully. Thank you for shopping at Winkel!",
  ht: "Misyon akonpli! Kòmand ou a voye avèk siksè. Mèsi paske ou achte nan Winkel!",
};

/** La próxima de una lista, en orden, para que nunca repita la anterior. Lo recuerda cada dispositivo. */
export function nextTurn(list: "violin" | "fiesta") {
  const key = `winkel-winky-${list}`;
  const turn = (Number(window.localStorage.getItem(key)) || 0) + 1;
  window.localStorage.setItem(key, String(turn));
  return turn;
}
