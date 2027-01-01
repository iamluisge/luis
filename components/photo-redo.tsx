"use client";

import { useEffect, useState } from "react";
import { isSingleColor } from "@/components/color-circle";
import PhotoWarningDialog from "@/components/photo-warning";
import ProductAiFields, { aiFieldsProblem, emptyAiFields } from "@/components/product-ai-fields";
import ProductOptions, { emptyOptions, optionsProblem, photoExtension, photoGroupsOf, sizeTypeOf, variantsOf, type ProductOptionsValue } from "@/components/product-options";
import type { EditableVariant } from "@/components/variant-editor";
import { colorSamples } from "@/lib/colors";
import { fetchRetry } from "@/lib/fetch-retry";
import { newId } from "@/lib/new-id";
import { colorFolder, productColor } from "@/lib/photo";
import { photoPath } from "@/lib/photo-path";
import { acceptPhotos, isAccepted, photoWarning, type PhotoWarning } from "@/lib/repeated-photos";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Option = { color: string; design: string; size: string };
const bucket = "product-images";
const keyOf = ({ color, design, size }: Option) => JSON.stringify([color, design, size].map((text) => text.trim().toLocaleLowerCase("es")));
const nameOf = ({ color, design, size }: Option) => [color, design, size].filter(Boolean).join(" · ") || "Única opción";
const stays = "se queda";

/** Empieza como venía el producto: si era por color o por diseño, y con sus tallas. */
function startingOptions(variants: EditableVariant[]): ProductOptionsValue {
  const kinds = (["color", "design", "size"] as const).filter((kind) => variants.some((variant) => variant[kind]));
  const size = [...new Set(variants.map((variant) => variant.size).filter(Boolean))];
  // Si era uno solo, se pregunta otra vez: quizá la foto equivocada hizo que se guardara así.
  return { ...emptyOptions, kinds: kinds.length > 0 ? kinds : null, size, sizeType: size.length > 0 ? sizeTypeOf(size) : "" };
}

/** Borra todas las fotos de un producto ya guardado y sube otras, organizadas por la IA. Lo viejo se queda hasta que lo nuevo esté guardado. */
export default function PhotoRedo({ product, photos, onClose, onSaved }: {
  product: { id: string; name: string; inventory_variants: EditableVariant[] };
  photos: { url: string }[];
  onClose: () => void;
  onSaved: () => Promise<void>;
}) {
  const [options, setOptions] = useState(() => startingOptions(product.inventory_variants));
  const [fields, setFields] = useState(emptyAiFields);
  /** Cuál es ahora cada opción que había, por su id. */
  const [now, setNow] = useState<Record<string, string>>({});
  /** Alguna sin existencia tiene facturas: también hay que preguntar por esas. */
  const [askAll, setAskAll] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const [warning, setWarning] = useState<PhotoWarning | null>(null);
  const [answers, setAnswers] = useState(0);

  useEffect(() => {
    let active = true;
    const files = [...Object.values(options.photos).flat(), ...options.unplaced];
    const timer = window.setTimeout(() => void getSupabaseBrowserClient()?.auth.getSession()
      .then(({ data }) => data.session && files.length > 0 ? photoWarning(files, product.id, data.session.access_token, false) : null)
      .then((found) => { if (active) setWarning(found); })
      // Al guardar se comprueba otra vez.
      .catch((error: unknown) => console.warn("No se pudo comprobar si las fotos están en otro producto.", error)), 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [answers, options.photos, options.unplaced, product.id]);

  const ready = !optionsProblem(options);
  const fresh: Option[] = ready ? variantsOf(options) : [];
  const oldKeys = new Set(product.inventory_variants.map(keyOf));
  const freshKeys = new Set(fresh.map(keyOf));
  // Las que se llaman igual siguen siendo las mismas. Por las demás se pregunta si tienen mercancía o facturas.
  const lost = product.inventory_variants.filter((variant) => !freshKeys.has(keyOf(variant)));
  const asked = ready ? lost.filter((variant) => variant.stock > 0 || askAll) : [];
  const free = fresh.filter((option) => !oldKeys.has(keyOf(option)));
  const answerOf = (variant: EditableVariant) => {
    const answer = now[variant.id] ?? "";
    if (answer === stays || free.some((option) => keyOf(option) === answer)) return answer;
    return asked.length === 1 && free.length === 1 ? keyOf(free[0]) : "";
  };

  async function save() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    const problem = optionsProblem(options) || aiFieldsProblem(fields);
    if (problem) return setErrorMessage(problem);
    const unanswered = asked.find((variant) => !answerOf(variant));
    if (unanswered) return setErrorMessage(`Dinos cuál es ahora «${nameOf(unanswered)}», para no perder su mercancía.`);
    const taken = asked.map(answerOf).filter((answer) => answer !== stays);
    if (new Set(taken).size < taken.length) return setErrorMessage("Pusiste dos opciones viejas en la misma nueva. Cada una debe ir en una distinta.");
    const kept = ({ id, stock }: EditableVariant) => ({ id, stock, was: stock });
    const variants = [
      ...fresh.map((option) => {
        const key = keyOf(option);
        const old = product.inventory_variants.find((variant) => keyOf(variant) === key) ?? asked.find((variant) => answerOf(variant) === key);
        return old ? { ...option, ...kept(old) } : { ...option, stock: 0 };
      }),
      ...asked.filter((variant) => answerOf(variant) === stays).map((variant) => ({ color: variant.color, design: variant.design, size: variant.size, ...kept(variant) })),
    ];
    setBusy(true);
    setErrorMessage("");
    const uploaded: string[] = [];
    const accepted: string[] = [];
    /** null: no se pudo saber. */
    const isSaved = async () => {
      const { data, error } = await supabase.from("inventory_variant_images").select("id").in("storage_path", uploaded).limit(1);
      return error ? null : data.length > 0;
    };
    try {
      const { data } = await supabase.auth.getSession();
      if (!data.session) throw new Error("La sesión expiró. Inicia sesión de nuevo.");
      const wanted: { path: string; color: string }[] = [];
      for (const color of photoGroupsOf(options)) {
        for (const [index, file] of options.photos[color].entries()) {
          const swatch = index === 0 && options.kinds?.includes("color") && isSingleColor(color)
            ? await productColor(file, colorSamples[color]).then((found) => found.replace("#", "-"), () => "") : "";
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
      }
      const response = await fetchRetry("/api/inventory/products/redo", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session.access_token}` },
        body: JSON.stringify({ product: product.id, photos: wanted, variants, was: photos.map((photo) => photoPath(photo.url)), accepted, description: fields.description, category: fields.category }),
      }, async () => await isSaved() === true);
      if (response && !response.ok) {
        const result = await response.json().catch(() => null) as { error?: string; code?: string } | null;
        if (result?.code === "VARIANT_HAS_HISTORY") setAskAll(true);
        throw new Error(result?.error ?? "No se pudo guardar. El producto se quedó como estaba: inténtalo otra vez.");
      }
      await onSaved();
    } catch (error) {
      console.error("No se reemplazaron las fotos.", error);
      if (uploaded.length > 0) {
        const saved = await isSaved();
        // La respuesta se perdió, pero sí se guardó.
        if (saved) return void await onSaved();
        if (saved === false) await supabase.storage.from(bucket).remove(uploaded);
      }
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) ? error.message : "No se pudo guardar. Inténtalo otra vez.");
      setBusy(false);
    }
  }

  return (
    <>
    <div className="staff-dialog">
      <div data-trabajo className="product-editor photo-redo" role="dialog" aria-modal="true" aria-labelledby="photo-redo-title">
        <h2 id="photo-redo-title">Subir las fotos de nuevo</h2>
        <p>{product.name}</p>
        <p className="photo-redo-old">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photos.slice(0, 6).map((photo) => <img key={photo.url} src={photo.url} alt="" />)}
          <span>Estas fotos se borran cuando guardes las nuevas. El nombre, el costo y los precios no cambian.</span>
        </p>
        <fieldset className="inventory-form" disabled={busy}>
          <ProductOptions value={options} onChange={setOptions} onError={setErrorMessage} />
          <ProductAiFields photoGroups={[...photoGroupsOf(options).map((group) => options.photos[group] ?? []), options.unplaced]} value={fields} onChange={setFields} />
        </fieldset>
        {asked.length > 0 && (
          <fieldset disabled={busy}>
            <legend>¿Cuál es ahora cada una?</legend>
            <p>Estas opciones ya tenían mercancía o facturas. Dinos cuál es cada una con las fotos nuevas, para no perder nada.</p>
            {asked.map((variant) => (
              <label className="staff-field" key={variant.id}>{nameOf(variant)} ({variant.stock} {variant.stock === 1 ? "unidad" : "unidades"})
                <select value={answerOf(variant)} onChange={(event) => setNow((current) => ({ ...current, [variant.id]: event.target.value }))}>
                  <option value="" disabled>Elige cuál es</option>
                  {free.map((option) => <option key={keyOf(option)} value={keyOf(option)}>{nameOf(option)}</option>)}
                  <option value={stays}>Dejarla como está, sin foto</option>
                </select>
              </label>
            ))}
          </fieldset>
        )}
        {errorMessage && <p className="staff-error repeated-photo" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="button" disabled={busy} onClick={() => void save()}>{busy ? "Guardando…" : "Borrar las viejas y guardar estas"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button></div>
      </div>
    </div>
      {warning && !busy && (
        <PhotoWarningDialog
          warning={warning}
          onAccept={() => { acceptPhotos(warning.files); setAnswers(answers + 1); }}
          onReject={() => {
            const good = (files: File[]) => files.filter((file) => !warning.files.includes(file));
            setOptions((current) => ({ ...current, photos: Object.fromEntries(Object.entries(current.photos).map(([group, files]) => [group, good(files)])), unplaced: good(current.unplaced) }));
          }}
        />
      )}
    </>
  );
}
