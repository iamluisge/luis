/**
 * Imprime sin la ventana del navegador: dibuja cada página y se la pasa a «Impresora Winkel», el programa que está en la
 * computadora (carpeta impresora), que la manda a la impresora que le toca.
 */
const helper = "http://localhost:8377";
const fontSheet = "https://fonts.googleapis.com/css2?family=DM+Sans:wght@400;500;600;700&display=swap";
const pxPerMm = 96 / 25.4;

export type PrinterSetup = { printers: { name: string; ready: boolean }[]; chosen: Record<string, string> };
/** En milímetros. Sin alto, el papel es un rollo y mide lo que mida lo impreso. */
export type PageSize = { width: number; height?: number; padding: number; dpi: number };
export type PrintProblem = "OFFLINE" | "NOT_CHOSEN" | "FAILED";

/** Lo último que contestó el programa: buscar las impresoras tarda, y al imprimir él mismo vuelve a comprobar la suya. */
let known: PrinterSetup | null = null;

/** null: el programa no está en este equipo. */
export async function printerSetup(chosen?: Record<string, string>): Promise<PrinterSetup | null> {
  known = await askSetup(chosen);
  return known;
}

async function askSetup(chosen?: Record<string, string>): Promise<PrinterSetup | null> {
  try {
    if (chosen) await fetch(`${helper}/elegir`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(chosen) });
    const response = await fetch(`${helper}/`, { cache: "no-store", signal: AbortSignal.timeout(20_000) });
    return response.ok ? await response.json() as PrinterSetup : null;
  } catch { return null; }
}

const dataUrl = (blob: Blob) => new Promise<string>((resolve, reject) => {
  const reader = new FileReader();
  reader.onload = () => resolve(reader.result as string);
  reader.onerror = () => reject(reader.error);
  reader.readAsDataURL(blob);
});
const load = async (url: string) => {
  const response = await fetch(url);
  if (!response.ok) throw new Error(`HTTP ${response.status}`);
  return response;
};

let fonts: Promise<string> | undefined;
/** La letra va dentro del dibujo: ahí no se puede bajar nada. */
function loadFonts() {
  fonts ??= (async () => {
    const css = await (await load(fontSheet)).text();
    const files = new Map<string, Promise<string>>();
    const faces = [...css.matchAll(/\/\* latin \*\/\s*(@font-face \{[^}]*\})/g)].map(([, face]) => face);
    for (const face of faces) {
      const url = face.match(/url\(([^)]+)\)/)![1];
      if (!files.has(url)) files.set(url, load(url).then((response) => response.blob()).then(dataUrl));
    }
    return (await Promise.all(faces.map(async (face) => face.replace(/url\(([^)]+)\)/, `url(${await files.get(face.match(/url\(([^)]+)\)/)![1])})`)))).join("");
  })();
  fonts.catch(() => { fonts = undefined; });
  return fonts.catch(() => "");
}

const images = new Map<string, Promise<string>>();
function loadImage(url: string) {
  let image = images.get(url);
  if (!image) {
    image = load(url).then((response) => response.blob()).then(dataUrl);
    images.set(url, image);
    image.catch(() => images.delete(url));
  }
  return image;
}

/** Se llama al abrir una pantalla que imprime: baja la letra y el logo, y busca la impresora, antes de que haga falta. */
export function warmDirectPrint(pictures: string[]) {
  void loadFonts();
  for (const picture of pictures) void loadImage(new URL(picture, window.location.href).href).catch(() => {});
  if (!known) void printerSetup();
}

function styles() {
  const rules: string[] = [];
  for (const sheet of document.styleSheets) {
    try {
      for (const rule of sheet.cssRules) if (rule instanceof CSSStyleRule && /print|barcode|is-label|^\*/.test(rule.selectorText)) rules.push(rule.cssText);
    } catch { /* La hoja de la letra es de otro sitio y no se deja leer. */ }
  }
  return rules.join("");
}

/** Lo más que se achica una hoja para que quepa lo que lleva escrito. */
const mostZoom = 1.6;

/** null: algo no cabe en la hoja ni achicándolo, y es mejor que lo reparta el navegador. */
async function drawPages(job: HTMLElement, size: PageSize) {
  const inner = (size.width - size.padding * 2) * pxPerMm;
  await document.fonts.ready;
  const css = `${await loadFonts()}${styles()}`;
  const drawn = new Map<string, Promise<string>>();
  const pages: { image: string; width: number; height: number }[] = [];
  for (const page of job.children) {
    // Con el papel más ancho en la misma proporción, todo sale un poco más pequeño y cabe.
    let zoom = 1;
    const used = () => page.getBoundingClientRect().height / pxPerMm + size.padding * 2 * zoom;
    job.style.width = `${inner}px`;
    while (size.height && used() > size.height * zoom + 0.5) {
      zoom += 0.05;
      if (zoom > mostZoom) return null;
      job.style.width = `${inner * zoom}px`;
    }
    const height = size.height ?? Math.ceil(used());
    const key = page.outerHTML;
    if (!drawn.has(key)) drawn.set(key, draw(page, job.className, css, { ...size, height }, zoom));
    pages.push({ image: await drawn.get(key)!, width: size.width, height });
  }
  return pages;
}

async function draw(page: Element, className: string, css: string, { width, height, padding, dpi }: Required<PageSize>, zoom: number) {
  const copy = page.cloneNode(true) as HTMLElement;
  await Promise.all([...copy.querySelectorAll("img")].map(async (image) => { image.src = await loadImage(image.src); }));
  const box = document.createElement("div");
  box.className = className;
  box.style.cssText = `position:static;box-sizing:border-box;width:${width * pxPerMm * zoom}px;padding:${padding * pxPerMm * zoom}px;background:#fff`;
  box.append(copy);
  const [dotsWide, dotsHigh] = [Math.ceil(width / 25.4 * dpi), Math.ceil(height / 25.4 * dpi)];
  const style = document.createElement("style");
  style.textContent = css;
  const source = `<svg xmlns="http://www.w3.org/2000/svg" width="${dotsWide}" height="${dotsHigh}" viewBox="0 0 ${width * pxPerMm * zoom} ${height * pxPerMm * zoom}"><foreignObject width="100%" height="100%">${new XMLSerializer().serializeToString(style)}${new XMLSerializer().serializeToString(box)}</foreignObject></svg>`;
  const picture = new Image();
  picture.src = `data:image/svg+xml;charset=utf-8,${encodeURIComponent(source)}`;
  await picture.decode();
  const canvas = document.createElement("canvas");
  canvas.width = dotsWide;
  canvas.height = dotsHigh;
  const context = canvas.getContext("2d", { willReadFrequently: true })!;
  context.fillStyle = "#fff";
  context.fillRect(0, 0, dotsWide, dotsHigh);
  context.drawImage(picture, 0, 0, dotsWide, dotsHigh);
  // Las térmicas solo queman o no queman el punto.
  if (dpi < 300) {
    const dots = context.getImageData(0, 0, dotsWide, dotsHigh);
    for (let at = 0; at < dots.data.length; at += 4) dots.data[at] = dots.data[at + 1] = dots.data[at + 2] = dots.data[at] + dots.data[at + 1] + dots.data[at + 2] < 450 ? 0 : 255;
    context.putImageData(dots, 0, 0);
  }
  return canvas.toDataURL("image/png").split(",")[1];
}

/** "browser": que imprima el navegador, porque aquí no está el programa. null: ya va saliendo. */
export async function printDirect(kind: string, job: HTMLElement, size: PageSize): Promise<{ problem: PrintProblem; printer: string } | "browser" | null> {
  const remembered = known?.chosen[kind] ? known : null;
  const setup = remembered ?? await printerSetup();
  if (!setup) return "browser";
  const printer = setup.chosen[kind] ?? "";
  if (!printer) return { problem: "NOT_CHOSEN", printer };
  try {
    const pages = await drawPages(job, size);
    if (!pages) return "browser";
    const response = await fetch(`${helper}/imprimir`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ kind, pages }) });
    if (response.ok) return null;
    const { error } = await response.json() as { error: string };
    return { problem: error === "OFFLINE" || error === "NOT_CHOSEN" ? error : "FAILED", printer };
  } catch (error) {
    console.error("No se pudo imprimir directo.", error);
    // El programa se pudo cerrar después de haberlo encontrado.
    if (remembered && !await printerSetup()) return "browser";
    return { problem: "FAILED", printer };
  }
}
