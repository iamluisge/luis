/** Winky con movimiento de verdad: cuadros de un video, en filas de ocho, en public/winky/<nombre>.webp. */
type Film = { width: number; height: number; count: number; /** Lo que dura una pasada. */ ms: number; /** Al terminar va y viene desde este cuadro; sin él, el final empata con el principio. */ from?: number; /** Cuánto abre la boca en cada cuadro, de 0 a 9. */ mouth?: string; /** Los cuadros en que está parpadeando: con ellos no se busca la boca, o se quedaría con los ojos pegados. */ blinks?: number[] };
export const films = {
  reposo: { width: 280, height: 264, count: 40, ms: 4458 },
  habla: { width: 280, height: 264, count: 64, ms: 4458, from: 0, mouth: "6797257764459960034321230670460344586754014226800322123222399764", blinks: [12, 13, 14, 15, 36, 37, 38, 39] },
  moto: { width: 400, height: 318, count: 64, ms: 4458, from: 0, mouth: "1114892320122068812355442102334652100699323232339963333321335322" },
} satisfies Record<string, Film>;
export type FilmName = keyof typeof films;
export const filmOf = (name: FilmName): Film => films[name];
export const hasFilm = (name: string): name is FilmName => name in films;

export type FilmImage = ImageBitmap | HTMLImageElement;
const images = new Map<FilmName, Promise<FilmImage>>();
/** Ya abierta y fuera del hilo de la página: con una imagen corriente, el teléfono la abría al pintar el primer cuadro y Winky se quedaba trabada. */
async function openFilm(name: FilmName): Promise<FilmImage> {
  const source = `/winky/${name}.webp`;
  if ("createImageBitmap" in window) {
    const response = await fetch(source);
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    try {
      return await createImageBitmap(await response.blob());
    } catch { /* Un navegador de antes: se usa la imagen corriente. */ }
  }
  const image = new Image();
  image.src = source;
  await image.decode();
  return image;
}
/** Se baja una sola vez, y queda lista para pintarse. */
export function filmImage(name: FilmName) {
  const ready = images.get(name);
  if (ready) return ready;
  const loading = openFilm(name);
  images.set(name, loading);
  // Si falló la conexión, la próxima vez se intenta de nuevo.
  loading.catch(() => images.delete(name));
  return loading;
}
