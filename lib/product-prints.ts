import type { SupabaseClient } from "@supabase/supabase-js";
import { eachOf, photoPrint, sameImage } from "@/lib/photo-print";

/** Solo en el servidor. */
type Known = { path: string; product: string; name: string; color: string; print: string | null };
export type RepeatedPhoto = { index: number; product: string; name: string; color: string; url: string };
const bucket = "product-images";

const savePrints = async (service: SupabaseClient, prints: { path: string; print: string }[]) => {
  if (prints.length === 0) return;
  const { error } = await service.rpc("save_photo_prints", { p_bucket: bucket, p_prints: prints });
  if (error) console.error("No se pudieron guardar las huellas de las fotos.", error);
};

/** Cuáles de estas fotos ya las tiene otro producto. "pending": fotos viejas que todavía no se han podido comparar. */
export async function repeatedPhotos(service: SupabaseClient, prints: string[], product: string, limitMs: number) {
  const { data, error } = await service.rpc("product_photo_prints");
  if (error) throw error;
  const known = (data as Known[]).filter((photo) => photo.product !== product);
  // Las que se subieron antes de existir esta revisión se van anotando una sola vez.
  const missing = known.filter((photo) => !photo.print);
  const fresh: { path: string; print: string }[] = [];
  await eachOf(missing, 16, Date.now() + limitMs, async (photo) => {
    try {
      const response = await fetch(service.storage.from(bucket).getPublicUrl(photo.path).data.publicUrl, { signal: AbortSignal.timeout(8000) });
      if (!response.ok) {
        // Una foto que ya no existe no se vuelve a buscar.
        if (response.status === 400 || response.status === 404) fresh.push({ path: photo.path, print: "-" });
        return;
      }
      photo.print = await photoPrint(await response.arrayBuffer());
      fresh.push({ path: photo.path, print: photo.print });
    } catch (cause) {
      console.warn("No se pudo leer una foto de un producto para compararla.", cause);
    }
  });
  await savePrints(service, fresh);
  const repeated = prints.flatMap((print, index): RepeatedPhoto[] => {
    const twin = known.find((photo) => photo.print && sameImage(print, photo.print));
    return twin ? [{ index, product: twin.product, name: twin.name, color: twin.color, url: service.storage.from(bucket).getPublicUrl(twin.path).data.publicUrl }] : [];
  });
  return { repeated, pending: missing.length - fresh.length };
}

/** Las fotos que ya están subidas, al guardar el producto. "accepted": las que se quisieron registrar aunque estén en otro. Si no queda ninguna repetida, se anotan todas. */
export async function checkUploaded(service: SupabaseClient, paths: string[], product: string, accepted: unknown) {
  const prints = await Promise.all(paths.map(async (path) => {
    const { data, error } = await service.storage.from(bucket).download(path);
    if (error) throw error;
    return photoPrint(await data.arrayBuffer());
  }));
  const found = await repeatedPhotos(service, prints, product, 8000);
  const repeated = found.repeated.filter(({ index }) => !Array.isArray(accepted) || !accepted.includes(paths[index]));
  if (repeated.length === 0) await savePrints(service, prints.map((print, index) => ({ path: paths[index], print })));
  return repeated;
}
export const repeatedText = ({ name, color }: Pick<RepeatedPhoto, "name" | "color">) => `Esa imagen ya está registrada en el producto «${name}»${color ? ` (${color})` : ""}. Quítala y sube otra.`;
