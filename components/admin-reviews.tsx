"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { Stars } from "@/components/stars";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type StaffReview = { id: string; rating: number; body: string | null; updated_at: string; hidden_at: string | null; hidden_by_name: string | null; product: string; customer: string; code: string; phone: string | null };
const filters = { all: "Todas", low: "1 y 2 estrellas", hidden: "Ocultas" } as const;
type Filter = keyof typeof filters;

export default function AdminReviews() {
  const staff = useStaff();
  const allowed = staff.role === "admin" || staff.role === "seller";
  const [reviews, setReviews] = useState<StaffReview[] | null>(null);
  const [filter, setFilter] = useState<Filter>("all");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_reviews");
    if (error) {
      reportBackground("No se pudieron cargar las opiniones.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el código de las opiniones." : "No se pudieron cargar las opiniones. Recarga la página.");
    }
    setErrorMessage("");
    setReviews(data as StaffReview[]);
  }, []);
  useEffect(() => { if (allowed) void load(); }, [allowed, load]);
  useLive(["messages"], load, { on: allowed });
  if (!allowed) return <p>Tu puesto no tiene acceso a las opiniones.</p>;

  async function hide(review: StaffReview) {
    setBusy(true);
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_hide_review", { p_review: review.id, p_hidden: !review.hidden_at });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar la opinión.", error);
      return setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
    }
    await load();
  }

  const visible = reviews?.filter((review) => !review.hidden_at) ?? [];
  const shown = reviews?.filter((review) => filter === "hidden" ? review.hidden_at : filter === "low" ? review.rating <= 2 && !review.hidden_at : true) ?? [];
  const average = visible.reduce((total, review) => total + review.rating, 0) / visible.length;
  return (
    <>
      <div className="staff-heading"><div><h1>Opiniones de clientes</h1><p className="staff-lead">Solo opina quien ya recibió el artículo.</p></div></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!reviews && !errorMessage && <p>Cargando…</p>}
      {reviews && (
        <section className="staff-card product-reviews">
          {visible.length > 0 && <p className="review-average"><strong>{average.toFixed(1)}</strong><Stars value={average} label={`${average.toFixed(1)} de 5 estrellas`} /><span>{visible.length === 1 ? "1 opinión" : `${visible.length} opiniones`}</span></p>}
          <div className="order-tabs" role="group" aria-label="Opiniones">{(Object.keys(filters) as Filter[]).map((name) => <button key={name} type="button" aria-pressed={filter === name} onClick={() => setFilter(name)}>{filters[name]}</button>)}</div>
          {shown.length === 0 && <p>{reviews.length === 0 ? "Todavía no hay opiniones." : "No hay ninguna."}</p>}
          <ul>
            {shown.map((review) => (
              <li key={review.id}>
                <div><strong>{review.product}</strong><Stars value={review.rating} label={`${review.rating} de 5 estrellas`} /></div>
                {review.body && <p>{review.body}</p>}
                <small>{review.customer} · {review.code}{review.phone && ` · ${formatPhone(review.phone)}`} · {shortDate(review.updated_at)}{review.hidden_at && ` · La ocultó ${review.hidden_by_name}`}</small>
                {staff.role === "admin" && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void hide(review)}>{review.hidden_at ? "Volver a mostrar" : "Ocultar de la tienda"}</button>}
              </li>
            ))}
          </ul>
        </section>
      )}
    </>
  );
}
