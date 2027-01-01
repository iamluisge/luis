"use client";

import { useEffect, useState } from "react";
import { isSingleColor } from "@/components/color-circle";
import { maxPhotos, maxPhotoSize, maxTotalPhotos, photoExtension } from "@/components/product-options";
import { colorSamples } from "@/lib/colors";
import { fetchRetry } from "@/lib/fetch-retry";
import { newId } from "@/lib/new-id";
import { colorFolder, productColor } from "@/lib/photo";
import { photoPath } from "@/lib/photo-path";
import PhotoWarningDialog from "@/components/photo-warning";
import { acceptPhotos, isAccepted, photoWarning, type PhotoWarning } from "@/lib/repeated-photos";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type EditablePhoto = { color: string; url: string };
type Item = { key: string; color: string; url: string; /** Una foto nueva, que todavía no se ha subido. */ file?: File };
type Props = {
  product: { id: string; name: string; inventory_variants: { color: string; design: string }[] };
  photos: EditablePhoto[];
  onClose: () => void;
  onSaved: () => void;
};

const same = (one: string, other: string) => one.toLocaleLowerCase("es") === other.toLocaleLowerCase("es");
const accept = "image/jpeg,image/png,image/webp,image/avif";
const bucket = "product-images";

/** Cambia, quita, agrega u ordena las fotos de un producto ya registrado. Nada se guarda hasta pulsar «Guardar fotos». */
export default function PhotoEditor({ product, photos, onClose, onSaved }: Props) {
  const [items, setItems] = useState<Item[]>(() => photos.map((photo) => ({ ...photo, key: photo.url })));
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [warning, setWarning] = useState<PhotoWarning | null>(null);
  /** Sube cada vez que se acepta una foto repetida, para mirar si queda otra. */
  const [answers, setAnswers] = useState(0);
  // Los colores del producto (o sus diseños), y los grupos viejos que todavía tengan fotos.
  const groups = [...new Set([...product.inventory_variants.map((variant) => variant.color || variant.design), ...photos.map((photo) => photo.color)])];
  const changed = items.length !== photos.length || items.some((item, index) => item.url !== photos[index].url || item.color !== photos[index].color);

  useEffect(() => {
    let active = true;
    const files = items.flatMap((item) => item.file ?? []);
    void getSupabaseBrowserClient()?.auth.getSession()
      .then(({ data }) => data.session && files.length > 0 ? photoWarning(files, product.id, data.session.access_token, false) : null)
      .then((found) => { if (active) setWarning(found); })
      // Al guardar se comprueba otra vez.
      .catch((error: unknown) => console.warn("No se pudo comprobar si las fotos están en otro producto.", error));
    return () => { active = false; };
  }, [answers, items, product.id]);

  const valid = (files: File[]) => {
    const good = files.every((file) => photoExtension(file) && file.size <= maxPhotoSize);
    setErrorMessage(good ? "" : "Usa fotos JPG, PNG, WebP o AVIF de hasta 8 MB cada una.");
    return good;
  };
  const itemOf = (file: File, color: string): Item => ({ key: newId(), color, file, url: URL.createObjectURL(file) });
  const countIn = (color: string) => items.filter((item) => item.color === color).length;

  function add(color: string, files: File[]) {
    if (files.length === 0 || !valid(files)) return;
    if (countIn(color) + files.length > maxPhotos) return setErrorMessage(`Puedes poner hasta ${maxPhotos} fotos en cada opción.`);
    if (items.length + files.length > maxTotalPhotos) return setErrorMessage(`Puedes subir hasta ${maxTotalPhotos} fotos por producto.`);
    setItems([...items, ...files.map((file) => itemOf(file, color))]);
  }
  function replace(old: Item, file: File | undefined) {
    if (file && valid([file])) setItems(items.map((item) => item.key === old.key ? itemOf(file, old.color) : item));
  }
  function move(moved: Item, color: string) {
    if (countIn(color) >= maxPhotos) return setErrorMessage(`Puedes poner hasta ${maxPhotos} fotos en cada opción.`);
    setErrorMessage("");
    setItems([...items.filter((item) => item.key !== moved.key), { ...moved, color }]);
  }
  const makeFirst = (first: Item) => setItems([first, ...items.filter((item) => item.key !== first.key)]);

  async function save() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    if (!changed) return onClose();
    if (items.length === 0) return setErrorMessage("El producto debe tener al menos una foto. Agrega la correcta antes de quitar la última.");
    const empty = product.inventory_variants.map((variant) => variant.color || variant.design)
      .find((color) => countIn(color) === 0 && photos.some((photo) => photo.color === color));
    if (empty !== undefined) return setErrorMessage(`«${empty || product.name}» se quedó sin fotos. Agrégale al menos una.`);
    setBusy(true);
    setErrorMessage("");
    const uploaded: string[] = [];
    const accepted: string[] = [];
    /** Lo que se subió y no quedó en el producto, se borra. Si no se sabe, se deja. */
    const cleanUp = async () => {
      if (uploaded.length === 0) return;
      const { data, error } = await supabase.from("inventory_variant_images").select("id").in("storage_path", uploaded).limit(1);
      if (error || data.length > 0) return;
      const { error: cleanupError } = await supabase.storage.from(bucket).remove(uploaded);
      if (cleanupError) console.error("No se pudieron limpiar las fotos que no se guardaron.", cleanupError);
    };
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("La sesión expiró. Inicia sesión de nuevo.");
      const wanted: { path: string; color: string }[] = [];
      for (const { file, color, url } of items) {
        if (!file) {
          wanted.push({ path: photoPath(url), color });
          continue;
        }
        let swatch = "";
        const isFirst = !wanted.some((photo) => photo.color === color);
        if (isFirst && isSingleColor(color) && product.inventory_variants.some((variant) => same(variant.color, color))) {
          swatch = await productColor(file, colorSamples[color]).then((found) => found.replace("#", "-"), () => "");
        }
        const path = `${product.id}/${colorFolder(color)}/${newId()}${swatch}.${photoExtension(file)}`;
        const { error } = await supabase.storage.from(bucket).upload(path, file, { contentType: file.type });
        if (error) {
          console.error("No se pudo subir una foto del producto.", error);
          throw new Error(`No se pudo subir la foto «${file.name}». Inténtalo otra vez.`);
        }
        uploaded.push(path);
        if (isAccepted(file)) accepted.push(path);
        wanted.push({ path, color });
      }
      const response = await fetchRetry("/api/inventory/products/photos", {
        method: "PUT",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ product: product.id, photos: wanted, was: photos.map((photo) => photoPath(photo.url)), accepted }),
      });
      if (!response?.ok) {
        const result = await response?.json().catch(() => null) as { error?: string } | null;
        throw new Error(result?.error ?? "No se pudieron guardar las fotos. Inténtalo otra vez.");
      }
      onSaved();
    } catch (error) {
      console.error("No se guardaron las fotos.", error);
      await cleanUp();
      setErrorMessage(error instanceof Error ? error.message : "No se pudieron guardar las fotos. Inténtalo otra vez.");
      setBusy(false);
    }
  }

  return (
    <>
    <div className="staff-dialog">
      <div data-trabajo className="product-editor photo-editor" role="dialog" aria-modal="true" aria-labelledby="photo-editor-title">
        <h2 id="photo-editor-title">Fotos del producto</h2>
        <p>{product.name}</p>
        <p>La primera foto es la principal: es la que se ve en la página web.</p>
        {groups.map((group) => {
          const own = items.filter((item) => item.color === group);
          return (
            <fieldset key={group} disabled={busy}>
              {(group || groups.length > 1) && <legend>{group || "General"}</legend>}
              <ul className="photo-editor-list">
                {own.map((item, index) => (
                  <li key={item.key}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    <img src={item.url} alt={`Foto ${index + 1}${group ? ` de ${group}` : ""}`} />
                    {index === 0 ? <span className="staff-pill">Principal</span> : <button className="staff-button is-light" type="button" onClick={() => makeFirst(item)}>Poner principal</button>}
                    <label className="staff-button">Cambiar<input className="visually-hidden" type="file" accept={accept} onChange={(event) => { replace(item, event.target.files?.[0]); event.target.value = ""; }} /></label>
                    <button className="staff-button is-danger" type="button" onClick={() => setItems(items.filter((other) => other.key !== item.key))}>Quitar</button>
                    {groups.length > 1 && (
                      <label className="staff-field">Es de<select value={group} onChange={(event) => move(item, event.target.value)}>{groups.map((other) => <option key={other} value={other}>{other || "General"}</option>)}</select></label>
                    )}
                  </li>
                ))}
                {own.length < maxPhotos && (
                  <li className="is-new"><label>+ Agregar fotos<input className="visually-hidden" type="file" multiple accept={accept} onChange={(event) => { add(group, [...event.target.files ?? []]); event.target.value = ""; }} /></label></li>
                )}
              </ul>
            </fieldset>
          );
        })}
        {errorMessage && <p className="staff-error repeated-photo" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : "Guardar fotos"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </div>
    </div>
      {warning && !busy && (
        <PhotoWarningDialog
          warning={warning}
          onAccept={() => { acceptPhotos(warning.files); setAnswers(answers + 1); }}
          onReject={() => setItems(items.filter((item) => !item.file || !warning.files.includes(item.file)))}
        />
      )}
    </>
  );
}
