"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import ExcusesDialog from "@/components/excuses-dialog";
import NewsIcon from "@/components/news-icon";
import { reportBackground } from "@/lib/background-error";
import { lookOf, seenColor } from "@/lib/news-looks";
import { shortDate } from "@/lib/orders";
import { loadNews, newsTopics, type NewsTopic } from "@/lib/staff-news";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Todo lo que hay por atender. Se marca como visto a mano y pasa a listo solo cuando se resuelve. */
export default function NewsCenter() {
  const [topics, setTopics] = useState<NewsTopic[] | null>(null);
  const [busy, setBusy] = useState(false);
  /** Viendo las justificaciones por inactividad. */
  const [judging, setJudging] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(() => loadNews().then((next) => { setTopics(next); setErrorMessage(""); }, (error) => {
    reportBackground("No se pudieron cargar las noticias.", error);
    setErrorMessage("No se pudieron cargar las noticias. Recarga la página.");
  }), []);
  useEffect(() => {
    void loadNews(true).then(setTopics, () => load());
    const timer = window.setInterval(load, 60_000);
    window.addEventListener("focus", load);
    window.addEventListener("winkel-news", load);
    return () => {
      window.clearInterval(timer);
      window.removeEventListener("focus", load);
      window.removeEventListener("winkel-news", load);
    };
  }, [load]);

  async function mark(marked: NewsTopic[], seen: boolean) {
    setBusy(true);
    const results = await Promise.all(marked.map((topic) => getSupabaseBrowserClient()!.rpc("see_staff_news", { p_kind: topic.kind, p_keys: seen ? topic.items.map((item) => item.key) : [] })));
    setBusy(false);
    const error = results.find((result) => result.error)?.error;
    if (error) {
      console.error("No se pudo marcar la noticia.", error);
      return setErrorMessage("No se pudo marcar como vista. Inténtalo otra vez.");
    }
    // Con esto se ponen al día esta lista y el aviso de arriba.
    window.dispatchEvent(new Event("winkel-news"));
  }

  const open = topics?.filter((topic) => topic.unseen > 0) ?? [];
  const markable = open.filter((topic) => !newsTopics[topic.kind].stays);
  const seen = topics?.filter((topic) => topic.unseen === 0 && topic.items.length > 0) ?? [];
  const clear = topics?.filter((topic) => topic.items.length === 0) ?? [];

  function row(topic: NewsTopic) {
    const info = newsTopics[topic.kind];
    const isNew = topic.unseen > 0;
    // Alguien puede tener varias: su nombre sale una sola vez.
    const labels = topic.kind === "excuses" ? [...new Set(topic.items.map((item) => item.label))] : topic.items.map((item) => item.label);
    const names = labels.slice(0, 3).join(", ");
    return (
      <li key={topic.kind} className={isNew ? "is-new" : undefined} style={{ "--look": isNew ? lookOf(topic.kind).color : seenColor } as CSSProperties}>
        <NewsIcon kind={topic.kind} seen={!isNew} />
        <span className="news-text">
          <Link href={info.href}><strong>{info.title(topic.items.length)}</strong></Link>
          {isNew && topic.unseen < topic.items.length && <> <span className="staff-pill is-out">{topic.unseen === 1 ? "1 nuevo" : `${topic.unseen} nuevos`}</span></>}
          <small>{names}{labels.length > 3 && ` y ${labels.length - 3} más`}</small>
          {info.stays && <small>{info.stays}</small>}
          {!isNew && topic.seen_at && <small>Lo viste el {shortDate(topic.seen_at)}. Sigue pendiente.</small>}
        </span>
        <span className="payment-actions">
          {topic.kind === "excuses"
            ? <button className="staff-button" type="button" onClick={() => setJudging(true)}>{topic.items.length === 1 ? info.action : "Ver justificaciones"}</button>
            : <Link className={`staff-button${isNew ? "" : " is-light"}`} href={info.href}>{info.action}</Link>}
          {!info.stays && <button className="staff-button is-light" type="button" disabled={busy} aria-label={`${isNew ? "Marcar como visto" : "Marcar sin leer"}: ${info.clear}`} onClick={() => void mark([topic], isNew)}>{isNew ? "Marcar como visto" : "Marcar sin leer"}</button>}
        </span>
      </li>
    );
  }

  return (
    <section className="staff-card news-center">
      <header><h2>Por atender</h2>{markable.length > 1 && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void mark(markable, true)}>Marcar todo como visto</button>}</header>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {!topics && !errorMessage && <p>Cargando…</p>}
      {topics && open.length === 0 && <p>✓ No hay nada nuevo.</p>}
      <ul>{open.map(row)}</ul>
      {seen.length > 0 && <><h3>Ya visto</h3><ul>{seen.map(row)}</ul></>}
      {clear.length > 0 && <><h3>Listo</h3><ul className="news-clear">{clear.map((topic) => <li key={topic.kind} style={{ "--look": seenColor } as CSSProperties}><Link href={newsTopics[topic.kind].href}><NewsIcon kind={topic.kind} seen /> {newsTopics[topic.kind].clear} ✓</Link></li>)}</ul></>}
      {judging && <ExcusesDialog onClose={() => setJudging(false)} onChanged={() => window.dispatchEvent(new Event("winkel-news"))} />}
    </section>
  );
}
