/** El mensaje a los clientes del sistema anterior que dejaron de comprar. Winkel antes se llamaba Yanges, y así la conocen. */
export const winBackMark = "antiguo Yanges";
export const defaultGroupLink = "https://chat.whatsapp.com/H4qV8n0vmqS1zu773Uuixa";
const refuse = "Si prefieres no recibir más mensajes, responde *NO*.";

/** Del enlace que se copia de WhatsApp, sin lo que trae detrás. */
export const cleanLink = (link: string) => link.trim().replace(/[?#].*$/, "").replace(/\/$/, "");

/** Solo el primer nombre, bien escrito. Vacío si no parece un nombre. */
export function firstName(name: string) {
  const first = name.normalize("NFC").replace(/^[^\p{L}]+/u, "").split(/[^\p{L}]+/u)[0] ?? "";
  return first.length < 3 ? "" : first[0].toLocaleUpperCase("es") + first.slice(1).toLocaleLowerCase("es");
}

const texts = [
  (hello: string, link: string) => `${hello} 👋 Te escribimos de *Winkel, ${winBackMark}*.\n\nHace tiempo que no compras con nosotros y te extrañamos. ¿Hubo algo que no te gustó o en lo que podamos mejorar? Tu opinión nos ayuda mucho.\n\nAhora publicamos toda la mercancía nueva en este grupo de WhatsApp. Entra aquí 👇\n${link}`,
  (hello: string, link: string) => `${hello} 😊 Somos *Winkel, ${winBackMark}*.\n\nNotamos que llevas un tiempo sin comprar y queremos saber cómo estás. ¿Pasó algo con tu última compra? Cuéntanos con confianza, que queremos hacerlo mejor.\n\nLa mercancía nueva la estamos publicando en nuestro grupo. Aquí puedes entrar 👇\n${link}`,
  (hello: string, link: string) => `${hello} 🤗 Te saluda *Winkel, ${winBackMark}*.\n\nTe extrañamos por aquí. ¿Por qué no has vuelto a comprar? Si fue el precio, la entrega o algo que hicimos mal, dínoslo y lo arreglamos.\n\nPara que veas todo lo que va llegando, entra a nuestro grupo de WhatsApp 👇\n${link}`,
  (hello: string, link: string) => `${hello} 👋 Te hablamos de *Winkel, ${winBackMark}*.\n\nHace un tiempo que no sabemos de ti. ¿Quedaste conforme con tu última compra? Nos gustaría saber qué podemos mejorar.\n\nEn este grupo publicamos la mercancía que va llegando. Te esperamos 👇\n${link}`,
];
export const winBackText = (name: string, link: string, turn: number) => `${texts[turn % texts.length](firstName(name) ? `Hola, *${firstName(name)}*` : "¡Hola!", link)}\n\n${refuse}`;

/** La lista en CSV: Nombre;Teléfono;…;Última compra;… */
export function readWinBackList(csv: string) {
  const rows = csv.replace(/^\ufeff/, "").split(/\r?\n/).filter(Boolean).map((line) => [...line.matchAll(/(?:^|;)(?:"((?:[^"]|"")*)"|([^;]*))/g)].map(([, quoted, plain]) => (quoted?.replace(/""/g, '"') ?? plain ?? "").trim()));
  const place = (title: RegExp) => rows[0]?.findIndex((cell) => title.test(cell)) ?? -1;
  const [name, phone, date] = [place(/^nombre/i), place(/^tel/i), place(/^[uú]ltima/i)];
  if (name < 0 || phone < 0 || date < 0) return null;
  return rows.slice(1).flatMap((row) => {
    const digits = (row[phone] ?? "").replace(/\D/g, "").slice(-10);
    // Excel cambia la fecha a día/mes/año al guardar.
    const [, day, month, year] = /^(\d{1,2})\/(\d{1,2})\/(\d{4})$/.exec(row[date] ?? "") ?? [];
    const last = year ? `${year}-${month.padStart(2, "0")}-${day.padStart(2, "0")}` : row[date];
    return digits.length === 10 && /^\d{4}-\d\d-\d\d$/.test(last ?? "") ? [{ name: row[name] ?? "", phone: digits, last_bought: last }] : [];
  });
}
