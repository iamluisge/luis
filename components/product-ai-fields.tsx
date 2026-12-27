"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { categories, departments, type Category } from "@/app/data/products";
import { fetchRetry } from "@/lib/fetch-retry";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { useDictation } from "@/lib/use-dictation";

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
const maxExplanation = 600;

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
  const [explanation, setExplanation] = useState("");
  const dictation = useDictation((text) => setExplanation(text.slice(0, maxExplanation)));
  const request = useRef<AbortController | null>(null);
  const photos = pickPhotos(photoGroups);
  const signature = photos.map((photo) => `${photo.name}:${photo.size}:${photo.lastModified}`).join("|");
  const latest = useRef({ photos, value, onChange, explanation });
  useEffect(() => { latest.current = { photos, value, onChange, explanation }; });

  /** Rellena lo que esté vacío; la descripción solo se reemplaza si se pide otra, y la categoría si se explicó qué es. */
  const generate = useCallback(async (replaceDescription: boolean, rejected = latest.current.value.rejected, replaceCategory = false) => {
    const supabase = getSupabaseBrowserClient();
    const { photos: chosen, value: before, onChange: change, explanation: explained } = latest.current;
    if (!supabase || (chosen.length === 0 && !explained.trim()) || before.working) return;
    const controller = new AbortController();
    request.current = controller;
    setErrorMessage("");
    change((current) => ({ ...current, working: true }));
    try {
      const body = new FormData();
      for (const photo of chosen) body.append("photo", await compressPhoto(photo, 900), "producto.jpg");
      if (replaceDescription && before.description.trim()) body.append("previous", before.description);
      if (explained.trim()) body.append("explanation", explained.trim());
      for (const category of rejected) body.append("rejected", category);
      const { data } = await supabase.auth.getSession();
      const response = await fetchRetry("/api/product-description", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` },
        body,
        signal: controller.signal,
      });
      const result = await response?.json().catch(() => null) as { description?: string; categories?: string[]; error?: string } | null;
      if (controller.signal.aborted) return;
      const description = result?.description;
      if (!response?.ok || !description) throw new Error(result?.error ?? "No se pudieron analizar las fotos. Inténtalo otra vez.");
      const suggested = categories.filter((item) => result?.categories?.includes(item))
        .sort((first, second) => result.categories!.indexOf(first) - result.categories!.indexOf(second));
      change((current) => {
        const next = { ...current, working: false };
        if (replaceDescription || !current.description.trim()) Object.assign(next, { description, descriptionReview: "review" });
        const [category, ...otherCategories] = suggested.filter((item) => !current.rejected.includes(item));
        if ((replaceCategory || !current.category) && category) Object.assign(next, { category, categoryReview: "review", otherCategories });
        return next;
      });
    } catch (error) {
      if (controller.signal.aborted) return;
      console.warn("No se pudieron analizar las fotos del producto.", error);
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) ? error.message : "No se pudieron analizar las fotos. Inténtalo otra vez.");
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
  /** Primero salen las otras que ya había pensado; cuando se acaban, vuelve a mirar las fotos. */
  function anotherCategory() {
    const rejected = value.category ? [...value.rejected, value.category] : value.rejected;
    const [category, ...otherCategories] = value.otherCategories;
    onChange((current) => ({ ...current, rejected, otherCategories, category: category ?? "", categoryReview: category ? "review" : "own" }));
    if (!category) void generate(false, rejected);
  }
  const card = (review: Review) => review === "review" ? "ai-field needs-review" : "ai-field";

  return (
    <>
      {value.working && <p className="ai-working" role="status">{photos.length > 0 ? "Mirando las fotos para poner" : "Escribiendo"} la categoría y la descripción…</p>}
      {errorMessage && <p className="ai-failed" role="alert">{errorMessage}</p>}

      <section className="ai-field is-explain">
        <label>Explícale a la IA qué producto es (opcional)
          <textarea
            maxLength={maxExplanation}
            rows={3}
            readOnly={value.working || dictation.listening || dictation.writing}
            value={explanation}
            onChange={(event) => setExplanation(event.target.value)}
            placeholder="Ejemplo: es una toalla de cocina para secar platos, no de baño. Es de microfibra y trae un lazo para colgarla."
          />
        </label>
        <p>{dictation.supported ? "Escríbelo o pulsa «Hablar» y díselo." : "Escríbelo aquí."} Con eso escribe la descripción y elige la categoría.</p>
        {dictation.listening && <p className="ai-listening" role="status">Te estoy escuchando… Pulsa «Terminar» cuando acabes.</p>}
        {dictation.writing && <p role="status">Escribiendo lo que dijiste…</p>}
        {dictation.problem && <p className="ai-failed" role="alert">{dictation.problem}</p>}
        <div>
          {dictation.supported && (
            <button
              className={dictation.listening ? "staff-button ai-mic is-listening" : "staff-button is-light ai-mic"}
              type="button"
              disabled={value.working || dictation.writing}
              onClick={() => dictation.listening ? dictation.stop() : void dictation.start(explanation)}
            >
              <svg aria-hidden="true" viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><rect x="9" y="3" width="6" height="11" rx="3" /><path d="M5 11a7 7 0 0 0 14 0M12 18v3" /></svg>
              {dictation.listening ? "Terminar" : "Hablar"}
            </button>
          )}
          <button className="staff-button" type="button" disabled={value.working || dictation.listening || dictation.writing || !explanation.trim()} onClick={() => void generate(true, value.rejected, true)}>{value.working ? "Generando…" : "Generar con mi explicación"}</button>
        </div>
      </section>

      <section className={card(value.categoryReview)}>
        <label>Categoría (obligatorio)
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
                disabled={value.working}
                onClick={anotherCategory}
              >No es esa, generar otra</button>
            </div>
          </>
        )}
        {value.categoryReview === "approved" && <p className="is-approved" role="status">✓ Categoría aprobada</p>}
        {!value.category && photos.length > 0 && !value.working && <div><button className="staff-button is-light" type="button" onClick={anotherCategory}>Generar con las fotos</button></div>}
      </section>

      <section className={card(value.descriptionReview)}>
        <label>Descripción (obligatorio)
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
