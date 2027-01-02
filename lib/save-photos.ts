import { compressPhoto } from "@/lib/photo";

/** El iPhone solo guarda en Fotos desde su menú de compartir; en los demás basta con descargar, y la galería la enseña sola. */
export const isApple = () => /iPhone|iPad|iPod/.test(navigator.userAgent) || /Macintosh/.test(navigator.userAgent) && navigator.maxTouchPoints > 1;

const ready = new Map<string, Promise<Blob>>();

/** Baja la foto original y la deja en JPG, que cualquier teléfono y WhatsApp aceptan. */
function photoFile(url: string) {
  const saved = ready.get(url);
  if (saved) return saved;
  const loading = (async () => {
    const response = await fetch(url, { signal: AbortSignal.timeout(30_000) });
    if (!response.ok) throw new Error(`La foto contestó ${response.status}.`);
    const blob = await response.blob();
    return blob.type === "image/jpeg" ? blob : compressPhoto(new File([blob], "foto", { type: blob.type }), 2000);
  })();
  ready.set(url, loading);
  loading.catch(() => ready.delete(url));
  return loading;
}

/** Las va bajando, para que al tocar el botón ya estén. */
export const preparePhotos = (urls: string[]) => { for (const url of urls) photoFile(url).catch(() => { /* Se intenta otra vez al compartirla. */ }); };
/** Este navegador puede mandar fotos a otra aplicación. */
export const canShareFiles = () => navigator.canShare?.({ files: [new File(["x"], "foto.jpg", { type: "image/jpeg" })] }) ?? false;

async function photoFiles(name: string, urls: string[]) {
  const clean = name.replace(/[^\p{L}\p{N} ]+/gu, " ").replace(/\s+/g, " ").trim() || "Winkel";
  return (await Promise.all(urls.map(photoFile))).map((blob, index) => new File([blob], `${clean}${urls.length > 1 ? ` ${index + 1}` : ""}.jpg`, { type: "image/jpeg" }));
}

/** Abre el menú de compartir del teléfono con las fotos solas, sin texto ni enlace. */
async function shareFiles(files: File[]): Promise<"saved" | "again" | "cancelled"> {
  try {
    await navigator.share({ files });
    return "saved";
  } catch (error) {
    if ((error as Error).name === "NotAllowedError") return "again";
    if ((error as Error).name === "AbortError") return "cancelled";
    throw error;
  }
}

/** Cuántas fotos acepta Chrome en Android cada vez que se comparte. */
export const photosPerShare = 10;

/** Para subirlas al estado de WhatsApp. WhatsApp solo deja abrir el estado directamente a las aplicaciones instaladas, y de una en una: desde una página se llega por el menú de compartir. "downloaded": este navegador no comparte fotos, y quedaron guardadas. */
export async function publishPhotos(name: string, urls: string[]): Promise<"saved" | "again" | "cancelled" | "downloaded"> {
  const files = await photoFiles(name, urls);
  if (navigator.canShare?.({ files })) return shareFiles(files);
  await downloadFiles(files);
  return "downloaded";
}

/** "again": en el iPhone, la foto tardó en bajar y hay que tocar otra vez; ya está lista y sale al momento. */
export async function savePhotos(name: string, urls: string[]): Promise<"saved" | "again" | "cancelled"> {
  const files = await photoFiles(name, urls);
  if (isApple() && navigator.canShare?.({ files })) return shareFiles(files);
  await downloadFiles(files);
  return "saved";
}

async function downloadFiles(files: File[]) {
  for (const [index, file] of files.entries()) {
    // Varias seguidas sin pausa: algunos navegadores solo guardan la última.
    if (index > 0) await new Promise((resolve) => setTimeout(resolve, 400));
    const link = document.createElement("a");
    link.href = URL.createObjectURL(file);
    link.download = file.name;
    document.body.append(link);
    link.click();
    link.remove();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 60_000);
  }
}
