import type { ReaderOptions } from "zxing-wasm/reader";

// Si se actualiza "zxing-wasm", se copia su archivo a public/lector con la versión nueva en el nombre.
const readerFile = "/lector/zxing_reader-3.1.9.wasm";
const options: ReaderOptions = { formats: ["EAN13", "UPCA", "Code128"], tryHarder: true, maxNumberOfSymbols: 4 };

let ready: Promise<(image: ImageData) => Promise<string[]>> | null = null;

/** El lector de códigos de barra con la cámara. Se descarga la primera vez que se abre y funciona también en iPhone. */
export function prepareBarcodeReader() {
  ready ??= import("zxing-wasm/reader").then(async ({ prepareZXingModule, readBarcodes }) => {
    await prepareZXingModule({ overrides: { locateFile: (path: string, prefix: string) => path.endsWith(".wasm") ? readerFile : prefix + path }, fireImmediately: true });
    return async (image: ImageData) => (await readBarcodes(image, options)).filter(({ isValid }) => isValid).map(({ text }) => text);
  });
  ready.catch(() => { ready = null; });
  return ready;
}
