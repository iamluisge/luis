import { compressPhoto } from "@/lib/photo";

/** Qué producto tiene ya cada foto elegida; vacío si ninguno. Se recuerda mientras la foto siga en el formulario. */
const checked = new WeakMap<File, string>();

/** Dice en qué producto está ya registrada alguna de estas fotos. Sin conexión no dice nada: al guardar se comprueba otra vez. */
export async function repeatedPhotoIn(files: File[], product: string, token: string) {
  const fresh = files.filter((file) => !checked.has(file));
  for (let tries = 0; fresh.length > 0 && tries < 4; tries += 1) {
    const form = new FormData();
    form.append("product", product);
    // Una foto que el navegador no puede leer ya la rechaza el formulario.
    const small = await Promise.all(fresh.map((file) => compressPhoto(file, 600).catch(() => file)));
    small.forEach((photo, index) => form.append("photo", photo, `${index}.jpg`));
    const response = await fetch("/api/inventory/photo-check", { method: "POST", headers: { Authorization: `Bearer ${token}` }, body: form });
    if (!response.ok) throw new Error(`HTTP ${response.status}`);
    const { repeated, pending } = await response.json() as { repeated: { index: number; name: string; color: string }[]; pending: number };
    // La primera vez el sistema todavía va leyendo las fotos viejas: se pregunta de nuevo hasta que las tenga todas.
    if (pending > 0 && repeated.length === 0 && tries < 3) continue;
    fresh.forEach((file, index) => {
      const twin = repeated.find((photo) => photo.index === index);
      checked.set(file, twin ? `«${twin.name}»${twin.color ? ` (${twin.color})` : ""}` : "");
    });
    break;
  }
  const file = files.find((photo) => checked.get(photo));
  return file ? `La imagen «${file.name}» ya está registrada en el producto ${checked.get(file)}. Quítala y sube otra.` : "";
}
