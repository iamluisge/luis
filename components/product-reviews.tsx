"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { Stars, StarPicker } from "@/components/stars";
import { reportBackground } from "@/lib/background-error";
import type { Translate } from "@/lib/i18n";
import { shortDate } from "@/lib/orders";
import { reviewsChanged, type MyReview, type Rating, type Review } from "@/lib/reviews";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const starNames = ["Muy malo", "Malo", "Regular", "Bueno", "Excelente"];

function ReviewForm({ mine, onSaved, t }: { mine: MyReview; onSaved: () => void; t: Translate }) {
  const [rating, setRating] = useState(mine.rating ?? 0);
  const [body, setBody] = useState(mine.body ?? "");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function save(event: FormEvent) {
    event.preventDefault();
    if (rating === 0) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("save_review", { p_product: mine.product_id, p_rating: rating, p_body: body });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la opinión.", error);
      return setErrorMessage(t("No se pudo guardar tu opinión. Inténtalo otra vez."));
    }
    window.dispatchEvent(new Event(reviewsChanged));
    onSaved();
  }

  return (
    <form className="review-form" onSubmit={(event) => void save(event)}>
      <StarPicker name={`review-${mine.product_id}`} value={rating} onChange={setRating} labels={starNames.map((name) => t(name))} />
      <textarea aria-label={t("Tu comentario (opcional)")} placeholder={t("Cuéntanos qué te pareció (opcional)")} rows={3} maxLength={600} value={body} onChange={(event) => setBody(event.target.value)} />
      {errorMessage && <p className="cart-price-note is-error" role="alert">{errorMessage}</p>}
      <button className="staff-button" type="submit" disabled={busy || rating === 0}>{t(busy ? "Guardando…" : mine.rating ? "Guardar cambios" : "Publicar opinión")}</button>
    </form>
  );
}

/** Lo que el cliente ya recibió. Vacío si no hay sesión o no ha comprado. */
function useMyReviews(enabled: boolean) {
  const [mine, setMine] = useState<MyReview[]>([]);
  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("my_reviews");
    if (error) reportBackground("No se pudieron cargar tus opiniones.", error);
    else setMine(data as MyReview[]);
  }, []);
  useEffect(() => {
    if (!enabled) return setMine([]);
    void load();
    window.addEventListener(reviewsChanged, load);
    return () => window.removeEventListener(reviewsChanged, load);
  }, [enabled, load]);
  return mine;
}

/** En la ventana del producto: el promedio, lo que dicen los demás y, si lo compró, su opinión. */
export default function ProductReviews({ productId, rating, signedIn, t }: { productId: string; rating?: Rating; signedIn: boolean; t: Translate }) {
  const [reviews, setReviews] = useState<Review[] | null>(null);
  const [writing, setWriting] = useState(false);
  const mine = useMyReviews(signedIn).find((item) => item.product_id === productId);

  useEffect(() => {
    let active = true;
    const load = () => void getSupabaseBrowserClient()?.rpc("reviews_of", { p_product: productId }).then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar las opiniones.", error);
      else if (active) setReviews(data as Review[]);
    });
    setReviews(null);
    setWriting(false);
    load();
    window.addEventListener(reviewsChanged, load);
    return () => {
      active = false;
      window.removeEventListener(reviewsChanged, load);
    };
  }, [productId]);

  if (!reviews) return null;
  return (
    <section className="product-reviews" aria-labelledby="reviews-title">
      <h3 id="reviews-title">{t("Opiniones de clientes")}</h3>
      {rating
        ? <p className="review-average"><strong>{rating.average.toFixed(1)}</strong><Stars value={rating.average} label={t("{value} de 5 estrellas", { value: rating.average })} /><span>{t(rating.count === 1 ? "1 opinión" : "{count} opiniones", { count: rating.count })}</span></p>
        : <p>{t("Todavía no hay opiniones de este artículo.")}</p>}
      {mine && (writing
        ? <ReviewForm mine={mine} t={t} onSaved={() => setWriting(false)} />
        : <button className="staff-button is-light" type="button" onClick={() => setWriting(true)}>{t(mine.rating ? "Cambiar mi opinión" : "Dar mi opinión")}</button>)}
      {!mine && <small>{t("Puedes opinar cuando recibas este artículo.")}</small>}
      <ul>
        {reviews.map((review) => (
          <li key={review.id}>
            <div><strong>{review.name}</strong><span className="review-verified">✓ {t("Compra verificada")}</span></div>
            <div><Stars value={review.rating} label={t("{value} de 5 estrellas", { value: review.rating })} /><small>{shortDate(review.date)}</small></div>
            {review.body && <p>{review.body}</p>}
          </li>
        ))}
      </ul>
    </section>
  );
}

/** En Mi cuenta: todo lo que recibió, para calificarlo. */
export function MyReviews({ t }: { t: Translate }) {
  const mine = useMyReviews(true);
  const [writing, setWriting] = useState("");
  if (mine.length === 0) return null;
  return (
    <section className="my-reviews">
      <h3>{t("Califica lo que compraste")}</h3>
      <ul>
        {mine.map((item) => (
          <li key={item.product_id}>
            <div><strong>{t(item.name)}</strong>{item.rating !== null && <Stars value={item.rating} label={t("{value} de 5 estrellas", { value: item.rating })} />}</div>
            {writing === item.product_id
              ? <ReviewForm mine={item} t={t} onSaved={() => setWriting("")} />
              : <button type="button" onClick={() => setWriting(item.product_id)}>{t(item.rating ? "Cambiar mi opinión" : "Dar mi opinión")}</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
