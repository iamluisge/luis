"use client";

import Link from "next/link";
import { useCallback, useEffect, useState, type CSSProperties } from "react";
import ExcusesDialog from "@/components/excuses-dialog";
import NewsIcon from "@/components/news-icon";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { lookOf } from "@/lib/news-looks";
import { shortDate } from "@/lib/orders";
import { loadNews, newsTopics, type NewsTopic } from "@/lib/staff-news";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type View = "new" | "seen" | "clear";
/** El color de cada aviso, y uno más claro para el brillo sobre lo oscuro. */
export const glowOf = (color: string) => ({ "--tone": color, "--lit": `color-mix(in oklab, ${color} 52%, #fff)` }) as CSSProperties;

/** Todo lo que hay por atender. Se marca como visto a mano y pasa a listo solo cuando se resuelve. */
export default function NewsCenter({ messages }: { /** Mensajes y tareas sin hacer. Null: todavía no se sabe. */ messages: number | null }) {
  /** Lo que se eligió ver en los cuadros de arriba. */
  const [view, setView] = useState<View | null>(null);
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

  useLive(["orders", "deliveries", "products", "messages", "staff"], load, { gap: 5 });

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
    return (
      <article key={topic.kind} className={isNew ? "is-new" : undefined} style={glowOf(lookOf(topic.kind).color)}>
        <header>
          <NewsIcon kind={topic.kind} />
          <h3>{info.title(topic.items.length)}</h3>
          <span className="att-state">{isNew && <i aria-hidden="true" />}{!isNew ? "Visto" : topic.unseen < topic.items.length ? topic.unseen === 1 ? "1 nuevo" : `${topic.unseen} nuevos` : "Nuevo"}</span>
        </header>
        <ul className="news-names">{labels.slice(0, 3).map((label, index) => <li key={index}>{label}</li>)}{labels.length > 3 && <li>y {labels.length - 3} más</li>}</ul>
        {(info.stays || !isNew && topic.seen_at) && <small>{!isNew && topic.seen_at ? `Lo viste el ${shortDate(topic.seen_at)}. Sigue pendiente.` : info.stays}</small>}
        <footer>
          {topic.kind === "excuses"
            ? <button className="is-main" type="button" onClick={() => setJudging(true)}>{topic.items.length === 1 ? info.action : "Ver justificaciones"}</button>
            : <Link className="is-main" href={info.href}>{info.action}</Link>}
          {!info.stays && <button type="button" disabled={busy} aria-label={`${isNew ? "Marcar como visto" : "Marcar sin leer"}: ${info.clear}`} onClick={() => void mark([topic], isNew)}>{isNew ? "Marcar como visto" : "Marcar sin leer"}</button>}
        </footer>
      </article>
    );
  }

  const boxes: { name: View; label: string; count: number; tone: string }[] = [
    { name: "new", label: "Por atender", count: open.length, tone: "red" },
    { name: "seen", label: "Vistas, sin resolver", count: seen.length, tone: "amber" },
    { name: "clear", label: "Todo al día", count: clear.length, tone: "green" },
  ];
  const shows = (name: View) => !view || view === name;

  return (
    <section className="att-board news-board" aria-label="Por atender">
      <header>
        <div>
          <h1>Novedades</h1>
          {topics && <p><i aria-hidden="true" className={open.length > 0 ? "is-alert" : undefined} /> {open.length === 0 ? "Estás al día: no hay nada nuevo." : open.length === 1 ? "Hay 1 asunto que necesita tu atención." : `Hay ${open.length} asuntos que necesitan tu atención.`}</p>}
        </div>
        {markable.length > 1 && <button type="button" disabled={busy} onClick={() => void mark(markable, true)}>✓ Marcar todo como visto</button>}
      </header>
      {errorMessage && <p className="att-note is-problem" role="alert">{errorMessage}</p>}
      {!topics && !errorMessage && <p className="att-note">Cargando…</p>}
      {topics && (
        <>
          <ul className="att-totals">
            {boxes.map(({ name, label, count, tone }) => <li key={name}><button type="button" data-tone={tone} className={count ? undefined : "is-zero"} aria-pressed={view === name} onClick={() => setView(view === name ? null : name)}><strong>{count}</strong><span>{label}</span></button></li>)}
            <li><button type="button" data-tone="blue" className={messages ? undefined : "is-zero"} onClick={() => document.getElementById("mensajes")?.scrollIntoView({ behavior: "smooth" })}><strong>{messages ?? "…"}</strong><span>Mensajes y tareas ↓</span></button></li>
          </ul>
          {view && <div className="att-report" data-tone={boxes.find(({ name }) => name === view)!.tone} role="status"><h3>{boxes.find(({ name }) => name === view)!.label}</h3><span /><button type="button" onClick={() => setView(null)}>Ver todo</button></div>}
          {shows("new") && (open.length > 0 ? <div className="att-people">{open.map(row)}</div> : <p className="att-note">✓ No hay nada nuevo.</p>)}
          {shows("seen") && (seen.length > 0 ? <><h2>Ya lo viste, pero sigue pendiente</h2><div className="att-people is-seen">{seen.map(row)}</div></> : view && <p className="att-note">✓ No queda nada pendiente.</p>)}
          {shows("clear") && clear.length > 0 && <><h2>Todo al día</h2><ul className="news-clear">{clear.map((topic) => <li key={topic.kind} style={glowOf(lookOf(topic.kind).color)}><Link href={newsTopics[topic.kind].href}><NewsIcon kind={topic.kind} /><span>{newsTopics[topic.kind].clear}</span><b aria-label="Listo">✓</b></Link></li>)}</ul></>}
        </>
      )}
      {judging && <ExcusesDialog onClose={() => setJudging(false)} onChanged={() => window.dispatchEvent(new Event("winkel-news"))} />}
    </section>
  );
}
