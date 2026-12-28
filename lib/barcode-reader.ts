import type { ReaderOptions } from "zxing-wasm/reader";

// Si se actualiza "zxing-wasm", se copia su archivo a public/lector con la versión nueva en el nombre.
const readerFile = "/lector/zxing_reader-3.1.9.wasm";
const options: ReaderOptions = { formats: ["EAN13", "UPCA", "Code128", "QRCode"], tryHarder: true, maxNumberOfSymbols: 4 };

let ready: Promise<(image: ImageData) => Promise<string[]>> | null = null;

/** El QR de la hoja de embalaje es un enlace que termina en el código del paquete. */
export const packageLink = (code: string) => `HTTPS://WWW.WINKEL.COM.DO/P/${code}`;
export const codeOf = (text: string) => text.trim().replace(/^.*[/\-]p[/\-](\d{13})$/i, "$1");

/** El lector de códigos de barra con la cámara. Se descarga la primera vez que se abre y funciona también en iPhone. */
export function prepareBarcodeReader() {
  ready ??= import("zxing-wasm/reader").then(async ({ prepareZXingModule, readBarcodes }) => {
    await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => path.endsWith(".wasm") ? readerFile : prefix + path }, fireImmediately: true });
    return async (image: ImageData) => (await readBarcodes(image, options)).filter(({ isValid }) => isValid).map(({ text }) => codeOf(text));
  });
  ready.catch(() => { ready = null; });
  return ready;
}
