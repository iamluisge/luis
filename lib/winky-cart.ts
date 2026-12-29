import type { Language } from "@/lib/i18n";

/** Lo que Winky le dice, después del violín, a quien lleva rato mirando sin poner nada en el carrito. Cortas: se oyen y se leen a la vez. */
export const emptyCartLines: Record<Language, string[]> = {
  es: [
    "¿Y ese carrito tan solito? ¿Los precios te asustaron? ¿Nada te enamora o solo viniste a curiosear?",
    "Tu carrito me preguntó si lo abandonaste. Le dije que solo estás escogiendo bien. ¿Verdad que sí?",
    "¿Serán los precios? Mira otra vez: aquí la única que llora soy yo.",
    "Ese carrito tiene más eco que una casa vacía. ¡Échale algo, que me da miedo!",
    "Mirar es gratis, pero llevárselo a casa se siente mejor.",
    "¿Te ayudo a escoger, o seguimos jugando a las miraditas con los productos?",
    "Tu carrito está a dieta y yo no lo mandé. ¿Le damos algo de comer?",
    "¿Es pena? No te preocupes, que yo no le cuento a nadie lo que compres.",
    "Yo aquí, con el violín en la mano, y tú sin poner ni una cucharita. ¡Qué corazón!",
    "Ese artículo que miraste también te miró a ti. ¡Eso es amor! No lo dejes plantado.",
    "¿Cuánto hace que no te das un gustico? Hoy es buen día, y yo no digo nada.",
    "Si tu carrito hablara, ya habría llamado a su mamá. ¡Ponle compañía!",
    "Tranquilo todo el mundo: nadie se va de aquí hasta que ese carrito sonría.",
    "Con seis artículos todo te sale al por mayor. ¡Y tú con cero! Me va a dar algo.",
    "¿Nada te gustó, o me tienes en suspenso como en las novelas?",
    "Le compuse una canción a tu carrito. Se llama «Vacío». ¿Me ayudas a cambiarle el título?",
    "Dos opciones: llenas el carrito, o me escuchas tocar otra. Y créeme, solo me sé una.",
    "¿Estás comparando precios? Hazlo con calma, que aquí te espero con el carrito abierto.",
    "Ese carrito nació para cargar cosas, no para dar pena. ¡Dale su oportunidad!",
    "Viniste, miraste y no pusiste nada. ¿Así se le hace a una perrita sentimental?",
  ],
  en: [
    "Why is that cart so lonely? Did the prices scare you? Did nothing steal your heart, or did you just come to look around?",
    "Your cart asked me if you abandoned it. I said you're just choosing carefully. Right?",
    "Is it the prices? Look again: I'm the only one crying here.",
    "That cart echoes more than an empty house. Put something in it, it's scaring me!",
    "Looking is free, but taking it home feels better.",
    "Shall I help you choose, or do we keep making eyes at the products?",
    "Your cart is on a diet, and I didn't order it. Shall we feed it something?",
    "Feeling shy? Don't worry, I won't tell anyone what you buy.",
    "Here I am, violin in hand, and you haven't added even a teaspoon. What a heart!",
    "That item you looked at looked back at you. That's love! Don't stand it up.",
    "When did you last treat yourself? Today is a good day, and I won't say a word.",
    "If your cart could talk, it would have called its mom by now. Give it some company!",
    "Everybody stay calm: nobody leaves until that cart smiles.",
    "With six items, everything goes wholesale. And you're at zero! I might faint.",
    "Didn't you like anything, or are you keeping me in suspense like a soap opera?",
    "I wrote a song for your cart. It's called “Empty”. Will you help me change the title?",
    "Two options: fill the cart, or hear me play another one. And trust me, I only know one.",
    "Comparing prices? Take your time, I'll be right here with the cart open.",
    "That cart was born to carry things, not to be pitied. Give it a chance!",
    "You came, you looked, and you added nothing. Is that how you treat a sentimental puppy?",
  ],
  ht: [
    "Poukisa panye sa a poukont li konsa? Èske pri yo fè ou pè? Anyen pa fè kè ou bat, oswa ou vin gade sèlman?",
    "Panye ou mande m si ou abandone l. Mwen di l se byen w ap chwazi. Pa vre?",
    "Èske se pri yo? Gade ankò: se mwen sèl k ap kriye isit la.",
    "Panye sa a fè plis eko pase yon kay vid. Mete yon bagay ladan l, li fè m pè!",
    "Gade se gratis, men mennen l lakay ou pi bon.",
    "Èske m ede ou chwazi, oswa n ap kontinye fè je dou ak pwodui yo?",
    "Panye ou ap fè rejim, epi se pa mwen ki mande l sa. Èske nou ba li manje?",
    "Èske ou wont? Pa enkyete ou, mwen p ap di pèsonn sa ou achte.",
    "Men mwen ak vyolon an nan men m, epi ou pa mete menm yon ti kiyè. Ala kè di!",
    "Atik ou te gade a te gade ou tou. Se lanmou sa! Pa kite l tann ou.",
    "Depi kilè ou pa fè tèt ou yon ti plezi? Jodi a se yon bon jou, epi mwen p ap di anyen.",
    "Si panye ou te ka pale, li t ap gentan rele manman l. Mete konpayi pou li!",
    "Tout moun rete kalm: pèsonn p ap soti isit la toutotan panye sa a pa souri.",
    "Ak sis atik, tout bagay vin nan pri an gwo. Epi ou gen zewo! M pral endispoze.",
    "Anyen pa t fè ou plezi, oswa w ap kenbe m nan sispans tankou nan telenovela?",
    "Mwen ekri yon chante pou panye ou. Li rele «Vid». Èske ou ede m chanje tit la?",
    "De chwa: ou plen panye a, oswa ou tande m jwe yon lòt. Epi kwè m, se yon sèl mwen konnen.",
    "W ap konpare pri? Pran tan ou, m ap tann ou la a ak panye a louvri.",
    "Panye sa a fèt pou pote bagay, pa pou fè moun lapenn. Ba li yon chans!",
    "Ou vini, ou gade, epi ou pa mete anyen. Se konsa yo trete yon ti chen santimantal?",
  ],
};
/** La que toca en ese turno, que empieza en 1. La página y la voz usan la misma. */
export const emptyCartLine = (language: Language, turn: number) => emptyCartLines[language][(Math.max(1, Math.abs(Math.trunc(turn)) || 1) - 1) % emptyCartLines[language].length];
export const orderSentText: Record<Language, string> = {
  es: "¡Misión cumplida! Tu pedido fue enviado con éxito. ¡Gracias por comprar en Winkel!",
  en: "Mission accomplished! Your order was sent successfully. Thank you for shopping at Winkel!",
  ht: "Misyon akonpli! Kòmand ou a voye avèk siksè. Mèsi paske ou achte nan Winkel!",
};

/** La próxima de una lista, en orden, para que nunca repita la anterior. Lo recuerda cada dispositivo. */
export function nextTurn() {
  const key = "winkel-winky-violin";
  const turn = (Number(window.localStorage.getItem(key)) || 0) + 1;
  window.localStorage.setItem(key, String(turn));
  return turn;
}
