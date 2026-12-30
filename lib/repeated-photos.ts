import { compressPhoto } from "@/lib/photo";

/** El producto que ya tiene la foto (`same`), o que parece ser el mismo artículo en otra foto. */
export type Twin = { product: string; name: string; color: string; url?: string; same: boolean };
export type PhotoWarning = { twin: Twin; files: File[] };
type Repeated = { index: number; product: string; name: string; color: string; url: string };

/** Lo que se sabe de cada foto elegida; se recuerda mientras siga en el formulario. */
const checked = new WeakMap<File, Promise<Twin | null>>();
/** Las que alguien vio repetidas y quiso registrar de todas formas. */
const accepted = new WeakSet<File>();
export const isAccepted = (file: File) => accepted.has(file);
export const acceptPhotos = (files: File[]) => files.forEach((file) => accepted.add(file));

const small = (file: File, side: number) => compressPhoto(file, side).catch(() => file);

async function sameImages(files: File[], product: string, token: string): Promise<(Twin | null)[]> {
  const photos = await Promise.all(files.map((file) => small(file, 600)));
  for (let tries = 0; ; tries += 1) {
    const form = new FormData();
    form.append("product", product);
    photos.forEach((photo, index) => form.append("photo", photo, `${index}.jpg`));
    const response = await fetch("/api/inventory/photo-check", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }).catch(() => null);
    if (!response?.ok) {
      if (tries < 2) continue;
      throw new Error(response ? `HTTP ${response.status}` : "Sin conexión");
    }
    const { repeated, pending } = await response.json() as { repeated: Repeated[]; pending: number };
    // La primera vez el sistema todavía va leyendo las fotos viejas: se pregunta de nuevo hasta que las tenga todas.
    if (pending > 0 && repeated.length === 0 && tries < 3) continue;
    return files.map((_, index) => {
      const twin = repeated.find((photo) => photo.index === index);
      return twin ? { product: twin.product, name: twin.name, color: twin.color, url: twin.url, same: true } : null;
    });
  }
}

/** Otra foto del mismo artículo: la reconoce el buscador por foto. Si no responde, no se avisa nada. */
async function sameArticle(file: File, product: string, token: string): Promise<Twin | null> {
  const form = new FormData();
  form.append("image", await small(file, 900), "foto.jpg");
  const response = await fetch("/api/product-image-search", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form }).catch(() => null);
  if (!response?.ok) return null;
  const { exactIds } = await response.json() as { exactIds?: string[] };
  const id = exactIds?.find((found) => found !== product);
  return id ? { product: id, name: "", color: "", same: false } : null;
}

/** Busca si alguna de estas fotos ya está en otro producto. "lookAlike": también si es el mismo artículo en otra foto; se mira la primera, que es la que lo enseña. */
export async function photoWarning(files: File[], product: string, token: string, lookAlike: boolean): Promise<PhotoWarning | null> {
  const fresh = files.filter((file) => !checked.has(file));
  if (fresh.length > 0) {
    const found = sameImages(fresh, product, token);
    fresh.forEach((file, index) => {
      const one = found.then((twins) => twins[index] ?? (lookAlike && file === files[0] ? sameArticle(file, product, token) : null));
      checked.set(file, one);
      // Lo que no se pudo comprobar se vuelve a intentar la próxima vez.
      one.catch(() => checked.delete(file));
    });
  }
  const twins = await Promise.all(files.map((file) => checked.get(file) ?? null));
  const open = files.flatMap((file, index) => {
    const twin = twins[index];
    return twin && !accepted.has(file) ? [{ file, twin }] : [];
  });
  if (open.length === 0) return null;
  const { twin } = open[0];
  // Se pregunta una sola vez por producto, aunque se repitan varias fotos.
  return { twin, files: open.filter((other) => other.twin.product === twin.product).map((other) => other.file) };
}
