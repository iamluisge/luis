/** Winky con movimiento de verdad: cuadros de un video, en filas de ocho, en public/winky/<nombre>.webp. */
type Film = { width: number; height: number; count: number; /** Lo que dura una pasada. */ ms: number; /** Al terminar va y viene desde este cuadro; sin él, el final empata con el principio. */ from?: number; /** Cuánto abre la boca en cada cuadro, de 0 a 9. */ mouth?: string };
export const films = {
  reposo: { width: 280, height: 264, count: 40, ms: 4458 },
  habla: { width: 280, height: 264, count: 64, ms: 4458, from: 0, mouth: "6797257764459960034321230670460344586754014226800322123222399764" },
  hombro: { width: 342, height: 450, count: 64, ms: 5167, from: 0, mouth: "6764436999854882246889999961210245654278500232246554432100110000" },
  anonuevo: { width: 330, height: 492, count: 64, ms: 4458, from: 24, mouth: "7778520001012233444551112881118882213999992002323222111222344444" },
  violin: { width: 380, height: 366, count: 64, ms: 4458, from: 0, mouth: "3322321124676553210012210221000589847999899888888888776677776666" },
  fiesta: { width: 330, height: 406, count: 64, ms: 4458, from: 8, mouth: "5555420013475313897001779233422234883259850137873344356999899999" },
  megafono: { width: 370, height: 376, count: 64, ms: 4458, from: 8, mouth: "7742227635579704325235655777334433567985645668999910046656475882" },
  moto: { width: 400, height: 318, count: 64, ms: 4458, from: 0, mouth: "1114892320122068812355442102334652100699323232339963333321335322" },
} satisfies Record<string, Film>;
export type FilmName = keyof typeof films;
export const filmOf = (name: FilmName): Film => films[name];
export const hasFilm = (name: string): name is FilmName => name in films;

const images = new Map<FilmName, Promise<HTMLImageElement>>();
/** Se baja una sola vez, y queda lista para pintarse. */
export function filmImage(name: FilmName) {
  const ready = images.get(name);
  if (ready) return ready;
  const image = new Image();
  image.src = `/winky/${name}.webp`;
  const loading = image.decode().then(() => image);
  images.set(name, loading);
  // Si falló la conexión, la próxima vez se intenta de nuevo.
  loading.catch(() => images.delete(name));
  return loading;
}
