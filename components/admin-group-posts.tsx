"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { defaultEmojis, groupName, postPhotos, postProblem, postText, unitsLeft, type PostEmojis, type PostProduct } from "@/lib/group-post";
import { shortDate } from "@/lib/orders";
import { catalogScreen, keep } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Product = PostProduct & { category: string | null; needs_data: boolean; photos: { color: string; url: string }[] };
type Post = { id: number; name: string; status: "waiting" | "failed" | "sent"; step: number; photos: number; problem: string | null };
type State = { posts: Post[]; posted: Record<string, string> };
type Group = { name: string; lastReceived: string | null };

const emojiKey = "winkel-emojis-publicacion";
const someEmojis = ["🎄", "🎁", "✨", "🔥", "💖", "🌸", "☀️", "🎉", "👑", "🛍️", "⭐", "🆕"];
const pageSize = 60;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** WhaTicket solo deja escribir en un chat donde alguien haya escrito en los últimos 7 días. */
const windowMs = 7 * 24 * 3600_000;
const openGroup = "WhaTicket solo deja publicar si otra persona escribió en el grupo en los últimos 7 días. Pide que alguien mande un punto (.) en el grupo desde otro teléfono";
const problems: Record<string, string> = {
  closed: `${openGroup}, y pulsa «Enviar otra vez».`,
  unknown: "WhaTicket no contestó y no sabemos si ese mensaje salió. Mira el grupo antes de seguir.",
  unconfirmed: "WhatsApp no terminó de recibir las fotos. Mira el grupo y pulsa «Enviar otra vez».",
  photo: "Una de las fotos ya no existe. Pulsa «Saltar y seguir», o corrige las fotos del producto.",
  rejected: "WhaTicket no aceptó el mensaje. Revisa que WhatsApp esté conectado en WhaTicket.",
};

const authorized = async () => {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token ?? ""}` };
};
const savedEmojis = (): PostEmojis => {
  try { return { ...defaultEmojis, ...JSON.parse(window.localStorage.getItem(emojiKey) ?? "{}") as Partial<PostEmojis> }; } catch { return defaultEmojis; }
};

/** Se eligen productos y salen al grupo de WhatsApp de uno en uno: primero las fotos de lo que queda y después el texto con sus precios. */
export default function AdminGroupPosts() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  // Sin copia guardada: con existencias viejas se podría elegir algo que ya no queda.
  const [products, setProducts] = useState<Product[] | null>(null);
  const [state, setState] = useState<State | null>(null);
  /** undefined: buscándolo. null: no está. */
  const [group, setGroup] = useState<Group | null | undefined>(undefined);
  const [emojis, setEmojis] = useState(defaultEmojis);
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [onlyReady, setOnlyReady] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  /** El producto que se tocó y no se puede publicar. */
  const [refused, setRefused] = useState("");
  const running = useRef(false);

  const loadState = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("group_posts_state");
    if (error) {
      console.error("No se pudo saber cómo va la publicación.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261230080000_group_posts.sql." : "No se pudo saber cómo va la publicación. Recarga la página.");
    }
    setState(data as State);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setEmojis(savedEmojis());
    void loadState();
    void authorized().then(async (headers) => {
      const [catalog, found] = await Promise.all([
        fetch("/api/inventory/products", { headers, cache: "no-store" }).catch(() => null),
        fetch("/api/group-posts", { headers, cache: "no-store" }).catch(() => null),
      ]);
      const { products: rows } = catalog?.ok ? await catalog.json() as { products: Product[] } : { products: null };
      const answer = await found?.json().catch(() => null) as { group?: Group | null; error?: string } | null;
      if (!active) return;
      if (rows) { setProducts(rows); keep(staff.id, catalogScreen, rows); } else setErrorMessage("No se pudieron cargar los productos. Recarga la página.");
      if (found?.ok) setGroup(answer?.group ?? null);
      else setErrorMessage(answer?.error ?? "No se pudo buscar el grupo. Recarga la página.");
    });
    return () => { active = false; };
  }, [isAdmin, loadState, staff.id]);

  const open = state?.posts.filter((post) => post.status !== "sent") ?? [];
  const failed = open[0]?.status === "failed" ? open[0] : undefined;
  const isSending = open.length > 0 && !failed;
  // Mientras la página esté abierta, ella misma pide que siga. Cerrada, sigue sola cada minuto.
  useEffect(() => {
    if (!isSending) return;
    const timer = window.setInterval(() => {
      void loadState();
      if (running.current) return;
      running.current = true;
      void authorized().then((headers) => fetch("/api/group-posts/run", { method: "POST", headers })).catch((error: unknown) => console.warn("No se pudo pedir que siga la publicación.", error)).finally(() => { running.current = false; });
    }, 2000);
    return () => window.clearInterval(timer);
  }, [isSending, loadState]);

  if (!isAdmin) return <p>Solo la administración puede publicar.</p>;

  const ready = (products ?? []).filter((product) => !product.needs_data).map((product) => {
    const photos = postPhotos(product, product.photos);
    return { product, photos, problem: postProblem(product, photos.length > 0) };
  });
  const words = plain(search).split(/\s+/).filter(Boolean);
  const shown = ready.filter(({ product, problem }) => (!onlyReady || !problem) && (!category || product.category === category) && words.every((word) => plain(product.name).includes(word)))
    // Los que se pueden publicar, primero.
    .sort((one, other) => Number(Boolean(one.problem)) - Number(Boolean(other.problem)));
  const selectable = shown.filter(({ problem }) => !problem);
  const picked = chosen.flatMap((id) => ready.find(({ product, problem }) => product.id === id && !problem) ?? []);
  const example = picked.at(-1);
  const categories = [...new Set(ready.flatMap(({ product }) => product.category ?? []))].sort((one, other) => one.localeCompare(other, "es"));
  const isClosed = group?.lastReceived ? Date.now() - Date.parse(group.lastReceived) > windowMs : false;

  function changeEmojis(next: PostEmojis) {
    setEmojis(next);
    try { window.localStorage.setItem(emojiKey, JSON.stringify(next)); } catch { /* Sin memoria en el navegador, se eligen otra vez. */ }
  }

  async function publish() {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const response = await fetch("/api/group-posts", { method: "POST", headers: { ...await authorized(), "Content-Type": "application/json" }, body: JSON.stringify({ products: picked.map(({ product }) => product.id), ...emojis }) });
      const result = await response.json() as { added?: number; left?: number; error?: string };
      if (!response.ok) throw new Error(result.error);
      setChosen([]);
      setNotice(result.left ? `${result.left} no entraron: ya estaban en la fila o se agotaron.` : "");
    } catch (error) {
      console.error("No se pudo publicar.", error);
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : "Se cortó la conexión. Mira abajo si la publicación empezó antes de intentarlo otra vez.");
    }
    await loadState();
    setBusy(false);
  }

  async function control(action: "again" | "skip" | "stop") {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("control_group_posts", { p_action: action });
    if (error) { console.error("No se pudo cambiar la publicación.", error); setErrorMessage("No se pudo hacer el cambio. Inténtalo otra vez."); }
    await loadState();
    setBusy(false);
  }

  const done = state?.posts.filter((post) => post.status === "sent").length ?? 0;
  return (
    <>
      <h1>Publicación</h1>
      <p>Elige los productos y salen al grupo de WhatsApp de uno en uno: primero las fotos de lo que queda disponible y después su texto.</p>
      {group && <p className={`staff-due${isClosed ? "" : " is-good"}`} role="status"><span><strong>{isClosed ? "Falta un paso en el grupo." : "✓ Grupo encontrado:"}</strong> <span translate="no">{group.name}</span>{isClosed && <>. <span>{`${openGroup}.`}</span></>}</span></p>}
      {group === null && <p className="staff-error" role="alert">No encontramos el grupo «{groupName}» en WhaTicket. Revisa que tenga ese mismo nombre.</p>}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      {notice && <p className="staff-due" role="status">{notice}</p>}

      {open.length > 0 && (
        <section className="staff-card post-progress" aria-live="polite">
          <h2>{failed ? "La publicación se detuvo" : "Publicando…"}</h2>
          <p><strong translate="no">{open[0].name}</strong> · {open[0].step < open[0].photos ? <>Foto {open[0].step + 1} de {open[0].photos}</> : "Enviando el texto"}</p>
          <p>{open.length === 1 ? "Es el último." : `Faltan ${open.length} productos.`} {!failed && "Puedes cerrar esta página: sigue saliendo solo."}</p>
          {failed && <p className="staff-error" role="alert">{problems[failed.problem ?? ""] ?? problems.rejected}</p>}
          <div className="staff-form-buttons">
            {failed && <button className="staff-button" type="button" disabled={busy} onClick={() => void control("again")}>Enviar otra vez</button>}
            {failed && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void control("skip")}>Saltar y seguir</button>}
            <button className="staff-button is-danger" type="button" disabled={busy} onClick={() => void control("stop")}>Detener la publicación</button>
          </div>
        </section>
      )}
      {open.length === 0 && done > 0 && <p className="staff-due is-good" role="status">{done === 1 ? "✓ 1 producto publicado en las últimas horas." : `✓ ${done} productos publicados en las últimas horas.`}</p>}

      <section className="staff-card post-setup">
        <div>
          <h2>Emojis del título</h2>
          <div className="post-emojis">
            <label className="staff-field">Izquierda<input value={emojis.left} maxLength={24} onChange={(event) => changeEmojis({ ...emojis, left: event.target.value })} /></label>
            <strong translate="no">NUEVA COLECCIÓN</strong>
            <label className="staff-field">Derecha<input value={emojis.right} maxLength={24} onChange={(event) => changeEmojis({ ...emojis, right: event.target.value })} /></label>
          </div>
          <div className="post-emoji-list" role="group" aria-label="Poner el mismo emoji en los dos lados">
            {someEmojis.map((emoji) => <button key={emoji} type="button" aria-pressed={emojis.left === emoji && emojis.right === emoji} onClick={() => changeEmojis({ left: emoji, right: emoji })}>{emoji}</button>)}
          </div>
        </div>
        <div>
          <h2>Así sale</h2>
          {example ? <>
            <p>{example.photos.length === 1 ? "1 foto y este texto:" : `${example.photos.length} fotos y este texto:`}</p>
            <pre className="post-text" translate="no">{postText(example.product, emojis)}</pre>
          </> : <p>Elige un producto para ver su publicación.</p>}
        </div>
      </section>

      <section className="staff-card">
        <div className="post-filters">
          <label className="staff-field">Buscar producto<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); }} /></label>
          <label className="staff-field">Categoría<select value={category} onChange={(event) => { setCategory(event.target.value); setLimit(pageSize); }}><option value="">Todas</option>{categories.map((name) => <option key={name} value={name}>{name}</option>)}</select></label>
          <label className="post-only"><input type="checkbox" checked={onlyReady} onChange={(event) => setOnlyReady(event.target.checked)} /> Solo los que se pueden publicar</label>
        </div>
        {!products ? <p>Cargando…</p> : shown.length === 0 ? <p>No hay productos así. Solo se publican los que tienen existencias, los cinco precios y fotos.</p> : <>
          <div className="staff-form-buttons">
            <button className="staff-button is-light" type="button" disabled={selectable.length === 0} onClick={() => setChosen([...new Set([...chosen, ...selectable.map(({ product }) => product.id)])].slice(0, 100))}>Elegir todos ({selectable.length})</button>
            {picked.length > 0 && <button className="staff-button is-light" type="button" onClick={() => setChosen([])}>Quitar la selección</button>}
          </div>
          <ul className="post-grid">
            {shown.slice(0, limit).map(({ product, photos, problem }) => {
              const place = picked.findIndex((one) => one.product.id === product.id);
              return (
                <li key={product.id}>
                  <button type="button" aria-pressed={place >= 0} aria-disabled={Boolean(problem)} onClick={() => problem ? setRefused(product.id) : setChosen(place >= 0 ? chosen.filter((id) => id !== product.id) : [...chosen, product.id])}>
                    {/* eslint-disable-next-line @next/next/no-img-element */}
                    {product.photos[0] && <img src={(photos[0] ?? product.photos[0]).url} alt="" loading="lazy" decoding="async" />}
                    {place >= 0 && <span className="post-place">{place + 1}</span>}
                    <strong translate="no">{product.name}</strong>
                    {problem ? <small className="post-refused" role={refused === product.id ? "alert" : undefined}>{problem}{refused === product.id && <>. <span>No se puede publicar.</span></>}</small> : <>
                      <small>{unitsLeft(product) === 1 ? "Queda 1" : `Quedan ${unitsLeft(product)}`}</small>
                      <small>{photos.length === 1 ? "1 foto" : `${photos.length} fotos`}</small>
                    </>}
                    {state?.posted[product.id] && <small className="post-before">Publicado: {shortDate(state.posted[product.id])}</small>}
                  </button>
                </li>
              );
            })}
          </ul>
          {shown.length > limit && <button className="staff-button is-light" type="button" onClick={() => setLimit(limit + pageSize)}>Ver más</button>}
        </>}
      </section>
      {picked.length > 0 && (
        <div className="post-bar"><button className="staff-button" type="button" disabled={busy || !group} onClick={() => void publish()}>{busy ? "Un momento…" : picked.length === 1 ? "Publicar 1 producto en el grupo" : `Publicar ${picked.length} productos en el grupo`}</button></div>
      )}
    </>
  );
}
