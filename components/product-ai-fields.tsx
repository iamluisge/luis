"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { categories, departments, type Category } from "@/app/data/products";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** own: lo puso la persona. review: lo propuso la IA y falta aprobarlo. */
type Review = "own" | "review" | "approved";
export type AiFieldsValue = {
  description: string;
  descriptionReview: Review;
  category: Category | "";
  categoryReview: Review;
  /** Otras categorías posibles, para cuando se rechaza la primera. */
  otherCategories: Category[];
  rejected: Category[];
  working: boolean;
};

export const emptyAiFields: AiFieldsValue = {
  description: "", descriptionReview: "own", category: "", categoryReview: "own", otherCategories: [], rejected: [], working: false,
};

/** Lo que falta por revisar, o "" si todo está aprobado. */
export function aiFieldsProblem(value: AiFieldsValue) {
  if (value.working) return "Espera a que la inteligencia artificial termine de mirar las fotos.";
  if (!value.category) return "Elige la categoría del producto.";
  if (value.categoryReview === "review") return "Revisa la categoría y pulsa «Está bien», o elige otra.";
  if (value.descriptionReview === "review" && value.description.trim()) return "Lee la descripción y pulsa «Está bien» para aprobarla.";
  return "";
}

const photosToSend = 4;

/** Primero una foto de cada color o diseño, y luego las demás. */
function pickPhotos(groups: File[][]) {
  const longest = Math.max(0, ...groups.map((group) => group.length));
  return Array.from({ length: longest }, (_, index) => groups.flatMap((group) => group[index] ?? [])).flat().slice(0, photosToSend);
}

export default function ProductAiFields({ photoGroups, value, onChange }: {
  photoGroups: File[][];
  value: AiFieldsValue;
  onChange: (change: (current: AiFieldsValue) => AiFieldsValue) => void;
}) {
  const [errorMessage, setErrorMessage] = useState("");
  const request = useRef<AbortController | null>(null);
  const photos = pickPhotos(photoGroups);
  const signature = photos.map((photo) => `${photo.name}:${photo.size}:${photo.lastModified}`).join("|");
  const latest = useRef({ photos, value, onChange });
  useEffect(() => { latest.current = { photos, value, onChange }; });

  /** Rellena lo que esté vacío; la descripción solo se reemplaza si se pide otra. */
  const generate = useCallback(async (replaceDescription: boolean) => {
    const supabase = getSupabaseBrowserClient();
    const { photos: chosen, value: before, onChange: change } = latest.current;
    if (!supabase || chosen.length === 0 || before.working) return;
    const controller = new AbortController();
    request.current = controller;
    setErrorMessage("");
    change((current) => ({ ...current, working: true }));
    try {
      const body = new FormData();
      for (const photo of chosen) body.append("photo", await compressPhoto(photo, 900), "producto.jpg");
      if (replaceDescription && before.description.trim()) body.append("previous", before.description);
      const { data } = await supabase.auth.getSession();
      const response = await fetch("/api/product-description", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body,
        signal: controller.signal,
      });
      const result = await response.json().catch(() => null) as { description?: string; categories?: string[]; error?: string } | null;
      if (controller.signal.aborted) return;
      const description = result?.description;
      if (!response.ok || !description) throw new Error(result?.error ?? "No se pudieron analizar las fotos. Inténtalo otra vez.");
      const suggested = categories.filter((item) => result?.categories?.includes(item))
        .sort((first, second) => result.categories!.indexOf(first) - result.categories!.indexOf(second));
      change((current) => {
        const next = { ...current, working: false };
        if (replaceDescription || !current.description.trim()) Object.assign(next, { description, descriptionReview: "review" });
        const [category, ...otherCategories] = suggested.filter((item) => !current.rejected.includes(item));
        if (!current.category && category) Object.assign(next, { category, categoryReview: "review", otherCategories });
        return next;
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn("No se pudieron analizar las fotos del producto.", error);
      setErrorMessage(error instanceof TypeError || !(error instanceof Error) ? "No hay conexión. Inténtalo otra vez." : error.message);
      change((current) => ({ ...current, working: false }));
    }
  }, []);

  // Al subir fotos se rellena solo, pero nunca encima de lo que ya exista.
  useEffect(() => {
    if (!signature) return;
    const timer = window.setTimeout(() => {
      const { description, category } = latest.current.value;
      if (!description.trim() || !category) void generate(false);
    }, 1500);
    return () => window.clearTimeout(timer);
  }, [signature, generate]);

  useEffect(() => () => request.current?.abort(), []);

  const chooseCategory = (category: Category | "") => onChange((current) => ({ ...current, category, categoryReview: "own", otherCategories: [] }));
  const card = (review: Review) => review === "review" ? "ai-field needs-review" : "ai-field";

  return (
    <>
      {value.working && <p className="ai-working" role="status">Mirando las fotos para poner la categoría y la descripción…</p>}
      {errorMessage && <p className="ai-failed" role="alert">{errorMessage}</p>}

      <section className={card(value.categoryReview)}>
        <label>Categoría
          <select required value={value.category} onChange={(event) => chooseCategory(event.target.value as Category)}>
            <option value="">{value.working ? "Mirando las fotos…" : "Sube las fotos o elígela tú"}</option>
            {departments.map((department) => (
              <optgroup key={department.name} label={department.name}>{department.categories.map((item) => <option key={item}>{item}</option>)}</optgroup>
            ))}
          </select>
        </label>
        {value.categoryReview === "review" && (
          <>
            <p role="status"><strong>¿Es correcta?</strong> La eligió la inteligencia artificial por las fotos.</p>
            <div>
              <button className="staff-button" type="button" onClick={() => onChange((current) => ({ ...current, categoryReview: "approved" }))}>Está bien</button>
              <button
                className="staff-button is-light"
                type="button"
                onClick={() => onChange((current) => ({ ...current, category: "", categoryReview: "own", rejected: current.category ? [...current.rejected, current.category] : current.rejected }))}
              >No es esa</button>
            </div>
          </>
        )}
        {value.categoryReview === "approved" && <p className="is-approved" role="status">✓ Categoría aprobada</p>}
        {!value.category && value.rejected.length > 0 && (
          <>
            <p role="status">Elige la correcta en la lista{value.otherCategories.length > 0 ? " o toca una de estas:" : "."}</p>
            {value.otherCategories.length > 0 && <div>{value.otherCategories.map((item) => <button className="staff-button is-light" key={item} type="button" onClick={() => chooseCategory(item)}>{item}</button>)}</div>}
          </>
        )}
      </section>

      <section className={card(value.descriptionReview)}>
        <label>Descripción
          <textarea
            maxLength={1000}
            rows={5}
            readOnly={value.working}
            aria-busy={value.working}
            value={value.description}
            onChange={(event) => {
              const description = event.target.value;
              onChange((current) => ({ ...current, description, descriptionReview: current.descriptionReview === "own" || !description.trim() ? "own" : "review" }));
            }}
            placeholder={value.working ? "Mirando las fotos…" : "Sube las fotos y se escribirá sola"}
          />
        </label>
        {value.descriptionReview === "review" && <p role="status"><strong>Léela antes de guardar.</strong> La escribió la inteligencia artificial: corrige lo que haga falta o genera otra.</p>}
        {value.descriptionReview === "approved" && <p className="is-approved" role="status">✓ Descripción aprobada</p>}
        <div>
          {value.descriptionReview === "review" && <button className="staff-button" type="button" disabled={value.working} onClick={() => onChange((current) => ({ ...current, descriptionReview: "approved" }))}>Está bien</button>}
          <button className="staff-button is-light" type="button" disabled={value.working || photos.length === 0} onClick={() => void generate(true)}>{value.description.trim() ? "Generar otra" : "Generar con las fotos"}</button>
        </div>
      </section>
    </>
  );
}
