import type { Language } from "@/lib/i18n";

/** Lo que Winky le dice, después del violín, a quien lleva rato mirando sin poner nada en el carrito. Cortas: se oyen y se leen a la vez. */
export const emptyCartLines: Record<Language, string[]> = {
  es: [
    "¿Qué pasa que no compras? ¿Están caros los precios, o es pena conmigo?",
    "¿Serán los precios? Mira otra vez: aquí la única que llora soy yo.",
    "Cinco minutos mirando. ¿Te decides, o le toco otra a tu carrito?",
    "Tu carrito está vacío y mi violín está cansado. ¿Arreglamos eso?",
    "¿Nada te gustó, o me tienes en suspenso?",
    "Mirar es gratis, pero llevárselo a casa se siente mejor.",
  ],
  en: [
    "What's stopping you? Are the prices too high, or are you just shy?",
    "Is it the prices? Look again: I'm the only one crying here.",
    "Five minutes looking. Will you decide, or should I play your cart another song?",
    "Your cart is empty and my violin is tired. Shall we fix that?",
    "Didn't you like anything, or are you keeping me in suspense?",
    "Looking is free, but taking it home feels better.",
  ],
  ht: [
    "Sa k pase ou pa achte? Èske pri yo twò chè, oswa ou wont?",
    "Èske se pri yo? Gade ankò: se mwen sèl k ap kriye isit la.",
    "Senk minit w ap gade. W ap deside, oswa m ap jwe yon lòt chante pou panye ou?",
    "Panye ou a vid epi vyolon mwen an fatige. Èske nou ranje sa?",
    "Anyen pa t fè ou plezi, oswa w ap kenbe m nan sispans?",
    "Gade se gratis, men mennen l lakay ou pi bon.",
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
