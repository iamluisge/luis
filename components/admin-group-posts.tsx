"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import EmojiMenu from "@/components/emoji-menu";
import GroupMessageEditor, { type GroupMessage } from "@/components/group-message";
import { useStaff } from "@/components/admin-shell";
import { reportBackground } from "@/lib/background-error";
import { canPost, closingMessages, defaultEmojis, groupOffer, isVideo, nextPosts, postGroups, postPhotos, postProblem, postText, postTitle, unitsLeft, wavesOf, type FoundGroup, type PostEmojis, type PostProduct } from "@/lib/group-post";
import { shortDate } from "@/lib/orders";
import { catalogScreen, keep } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Product = PostProduct & { category: string | null; created_at: string; season: string | null; needs_data: boolean; photos: { color: string; url: string }[] };
/** Un grupo con algo por salir: lo primero de su fila y cuánto le falta. */
type Lane = { ticket: string; group: string; /** El turno de su tanda. */ turn: number; name: string; status: "waiting" | "failed"; step: number; photos: number; problem: string | null; left: number };
type State = { lanes: Lane[]; /** El cierre está en la fila. */ closing: boolean; /** Cuántos se publicaron hoy. */ sent: number; posted: Record<string, string> };

const emojiKey = "winkel-emojis-publicacion";
const groupsKey = "winkel-grupos-publicacion";
const someEmojis = ["🎄", "🎁", "✨", "🔥", "💖", "🌸", "☀️", "🎉", "👑", "🛍️", "⭐", "🆕"];
/** Lo que no sale del catálogo: los más vendidos, lo que se acaba y lo que lleva un mes sin venderse. */
type Marks = { hot: string[]; low: string[]; idle: { id: string; days: number }[] };
const kinds = {
  all: { icon: "🛍️", name: "Toda" },
  offer: { icon: "🏷️", name: "En oferta" },
  fresh: { icon: "✨", name: "Recién llegada" },
  idle: { icon: "😴", name: "Mucho tiempo sin venderse" },
  hot: { icon: "🔥", name: "Más vendida" },
  low: { icon: "⏳", name: "Poca existencia" },
  never: { icon: "📣", name: "Nunca publicada" },
  season: { icon: "🎄", name: "De temporada" },
};
type Kind = keyof typeof kinds;
/** Dónde se pone el emoji que se toca. */
const sides = { both: "Los dos lados", left: "Izquierda", right: "Derecha" };
type Side = keyof typeof sides;
/** Los mismos días que la etiqueta «Nuevo» de la tienda. */
const freshMs = 15 * 24 * 3600_000;
const pageSize = 60;
/** Cuántos productos caben en una publicación. */
const most = 100;
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
const openGroup = "WhaTicket solo deja publicar si otra persona escribió en el grupo en los últimos 7 días. Pide que alguien mande un punto (.) en ese grupo desde otro teléfono";
const problems: Record<string, string> = {
  closed: `${openGroup}, y pulsa «Enviar otra vez».`,
  unknown: "WhaTicket no contestó y no sabemos si ese mensaje salió. Mira el grupo antes de seguir.",
  unconfirmed: "WhatsApp no terminó de recibir las fotos o el video. Mira el grupo y pulsa «Enviar otra vez».",
  undelivered: "WhatsApp no dejó publicar en este grupo. Casi siempre es porque el número de la tienda no es administrador y ahí solo escriben los administradores, o porque ya no está en el grupo. Arréglalo en el teléfono y pulsa «Enviar otra vez».",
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

const savedGroups = (): string[] => {
  try { const saved = JSON.parse(window.localStorage.getItem(groupsKey) ?? "") as unknown[]; return postGroups.map(({ key }) => key).filter((key) => saved.includes(key)); } catch { return []; }
};

/** Se eligen productos y salen a los grupos de WhatsApp de uno en uno: primero las fotos de lo que queda y después el texto con sus precios. */
export default function AdminGroupPosts() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  // Sin copia guardada: con existencias viejas se podría elegir algo que ya no queda.
  const [products, setProducts] = useState<Product[] | null>(null);
  const [state, setState] = useState<State | null>(null);
  const [groups, setGroups] = useState<FoundGroup[] | null>(null);
  /** WhaTicket no contestó al buscarlos. */
  const [busyGroups, setBusyGroups] = useState(false);
  const [wanted, setWanted] = useState<string[]>([]);
  /** El grupo que se tocó y donde no se puede publicar. */
  const [shut, setShut] = useState("");
  const [emojis, setEmojis] = useState(defaultEmojis);
  /** Si se publican productos, un mensaje escrito a mano o el cierre. */
  const [mode, setMode] = useState<"products" | "message" | "closing">("products");
  /** El cierre sale después del último producto. Se marca cada vez: en el día puede haber varias publicaciones y un solo cierre. */
  const [closes, setCloses] = useState(false);
  const [message, setMessage] = useState<GroupMessage>({ body: "", photos: [], uploading: 0 });
  const [side, setSide] = useState<Side>("both");
  const [showsEmojis, setShowsEmojis] = useState(false);
  const [chosen, setChosen] = useState<string[]>([]);
  const [search, setSearch] = useState("");
  const [category, setCategory] = useState("");
  const [kind, setKind] = useState<Kind>("all");
  const [marks, setMarks] = useState<Marks | null>(null);
  const [onlyReady, setOnlyReady] = useState(false);
  const [limit, setLimit] = useState(pageSize);
  /** Cuántos se publican solos, tal como se escribe. */
  const [amount, setAmount] = useState("30");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  /** El producto que se tocó y no se puede publicar. */
  const [refused, setRefused] = useState("");
  const running = useRef(false);

  const loadState = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("group_posts_progress");
    if (error) {
      reportBackground("No se pudo saber cómo va la publicación.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261230220000_group_posts_waves.sql." : "No se pudo saber cómo va la publicación. Recarga la página.");
    }
    setState(data as State);
  }, []);

  useEffect(() => {
    if (!isAdmin) return;
    let active = true;
    setEmojis(savedEmojis());
    setWanted(savedGroups());
    void loadState();
    const client = getSupabaseBrowserClient()!;
    void Promise.all([client.rpc("product_marks"), client.rpc("idle_products")]).then(([labels, idle]) => {
      if (labels.error || idle.error) reportBackground("No se pudo saber qué mercancía se vende más o menos.", labels.error ?? idle.error);
      if (active) setMarks({ hot: labels.data?.hot ?? [], low: labels.data?.low ?? [], idle: idle.data ?? [] });
    });
    let timer = 0;
    // Si WhaTicket está ocupado, se busca otra vez solo.
    const findGroups = async () => {
      const answer = await authorized().then((headers) => fetch("/api/group-posts", { headers, cache: "no-store" })).then((response) => response.json() as Promise<{ groups?: FoundGroup[] }>).catch(() => null);
      if (!active) return;
      setBusyGroups(!answer?.groups);
      if (answer?.groups) setGroups(answer.groups);
      else timer = window.setTimeout(() => void findGroups(), 15_000);
    };
    void findGroups();
    void authorized().then(async (headers) => {
      const catalog = await fetch("/api/inventory/products", { headers, cache: "no-store" }).catch(() => null);
      const { products: rows } = catalog?.ok ? await catalog.json() as { products: Product[] } : { products: null };
      if (!active) return;
      if (rows) { setProducts(rows); keep(staff.id, catalogScreen, rows); } else setErrorMessage("No se pudieron cargar los productos. Recarga la página.");
    });
    return () => { active = false; window.clearTimeout(timer); };
  }, [isAdmin, loadState, staff.id]);

  const lanes = state?.lanes ?? [];
  const isSending = lanes.some(({ status }) => status === "waiting");
  /** La tanda que va saliendo, y las que esperan. */
  const turns = [...new Set(lanes.filter(({ status }) => status === "waiting").map(({ turn }) => turn))];
  const shownLanes = lanes.filter(({ status, turn }) => status === "failed" || turn === turns[0]);
  const nextWaves = turns.slice(1).map((turn) => lanes.filter((lane) => lane.status === "waiting" && lane.turn === turn).map(({ group }) => group));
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
  /** En qué puesto sale dentro de cada grupo, o -1 si no es de ese grupo. */
  const places: Record<Kind, (product: Product) => number> = {
    all: () => 0,
    offer: (product) => groupOffer(product) ? 0 : -1,
    // Lo último que se subió, primero.
    fresh: (product) => { const age = Date.now() - Date.parse(product.created_at); return age < freshMs ? Math.max(0, age) : -1; },
    idle: (product) => marks?.idle.findIndex(({ id }) => id === product.id) ?? -1,
    hot: (product) => marks?.hot.indexOf(product.id) ?? -1,
    low: (product) => marks?.low.indexOf(product.id) ?? -1,
    never: (product) => !state || state.posted[product.id] ? -1 : 0,
    season: (product) => product.season ? 0 : -1,
  };
  const words = plain(search).split(/\s+/).filter(Boolean);
  const shown = ready.filter(({ product, problem }) => (!onlyReady || !problem) && places[kind](product) >= 0 && (!category || product.category === category) && words.every((word) => plain(product.name).includes(word)))
    // Los que se pueden publicar, primero.
    .sort((one, other) => Number(Boolean(one.problem)) - Number(Boolean(other.problem)) || places[kind](one.product) - places[kind](other.product));
  const selectable = shown.filter(({ problem }) => !problem);
  const picked = chosen.flatMap((id) => ready.find(({ product, problem }) => product.id === id && !problem) ?? []);
  const example = picked.at(-1);
  const count = Math.min(most, Math.max(0, Math.floor(Number(amount)) || 0));
  const able = ready.filter(({ problem }) => !problem).map(({ product }) => product);
  const automatic = nextPosts(able, state?.posted ?? {}, count);
  const categories = [...new Set(ready.flatMap(({ product }) => product.category ?? []))].sort((one, other) => one.localeCompare(other, "es"));
  const targets = groups?.filter((group) => wanted.includes(group.key) && canPost(group)) ?? [];

  function changeEmojis(next: PostEmojis) {
    setEmojis(next);
    try { window.localStorage.setItem(emojiKey, JSON.stringify(next)); } catch { /* Sin memoria en el navegador, se eligen otra vez. */ }
  }

  const isChosenEmoji = (emoji: string) => side !== "right" && emojis.left === emoji || side !== "left" && emojis.right === emoji;
  const pickEmoji = (emoji: string) => changeEmojis({ left: side === "right" ? emojis.left : emoji, right: side === "left" ? emojis.right : emoji });

  function toggleGroup(group: FoundGroup) {
    if (!canPost(group)) return setShut(group.key);
    setShut("");
    const usable = targets.map(({ key }) => key);
    chooseGroups(usable.includes(group.key) ? usable.filter((key) => key !== group.key) : [...usable, group.key]);
  }

  function chooseGroups(next: string[]) {
    setWanted(next);
    try { window.localStorage.setItem(groupsKey, JSON.stringify(next)); } catch { /* Sin memoria en el navegador, se eligen otra vez. */ }
  }

  /** "ids": los que escogió el sistema; sin ellos, los elegidos a mano. */
  async function publish(ids = picked.map(({ product }) => product.id)) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    try {
      const response = await fetch("/api/group-posts", { method: "POST", headers: { ...await authorized(), "Content-Type": "application/json" }, body: JSON.stringify({ groups: targets.map(({ key }) => key), ...(mode === "message" ? { message: { body: message.body, photos: message.photos.map(({ path }) => path) } } : mode === "closing" ? { closing: true } : { products: ids, closing: closes, ...emojis }) }) });
      const result = await response.json() as { added?: number; left?: number; error?: string };
      if (!response.ok) throw new Error(result.error);
      if (mode === "message") setMessage({ body: "", photos: [], uploading: 0 });
      else if (mode === "products") setChosen([]);
      setCloses(false);
      setNotice(result.left ? `${result.left} publicaciones no entraron: ya estaban en la fila o el producto se agotó.` : "");
    } catch (error) {
      console.error("No se pudo publicar.", error);
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : "Se cortó la conexión. Mira abajo si la publicación empezó antes de intentarlo otra vez.");
    }
    await loadState();
    setBusy(false);
  }

  async function control(action: "again" | "skip" | "stop", ticket?: string) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("control_group_posts", { p_action: action, ...(ticket ? { p_ticket: ticket } : {}) });
    if (error) { console.error("No se pudo cambiar la publicación.", error); setErrorMessage("No se pudo hacer el cambio. Inténtalo otra vez."); }
    await loadState();
    setBusy(false);
  }

  /** Si el cierre ya está en la fila, no se pone otra vez. */
  const isClosing = state?.closing ?? false;
  const usableGroups = groups?.filter(canPost).map(({ key }) => key) ?? [];
  const waves = wavesOf(targets);
  const isReady = products !== null && marks !== null && state !== null;
  const preview = example ?? selectable[0];
  const shownPost = mode === "closing" ? null : mode === "message" ? message.photos.length > 0 || message.body.trim() ? message : null : preview ? { photos: preview.photos, body: postText(preview.product, emojis) } : null;
  return (
    <div className="pub">
      <header className="pub-hero">
        <div>
          <h1>Publicación</h1>
          <p>Tu mercancía, directo a tus grupos de WhatsApp.</p>
          {targets.length > 0 && <span className="pub-live"><i aria-hidden="true" />{targets.length === 1 ? "1 grupo elegido" : `${targets.length} grupos elegidos`}</span>}
        </div>
        <dl>
          <div><dt>Listos para publicar</dt><dd>{isReady ? ready.filter(({ problem }) => !problem).length : "–"}</dd></div>
          <div><dt>Publicados hoy</dt><dd>{state ? state.sent : "–"}</dd></div>
          <div><dt>Elegidos</dt><dd>{picked.length}</dd></div>
        </dl>
      </header>

      {errorMessage && <p className="pub-alert" role="alert">{errorMessage}</p>}
      {notice && <p className="pub-note" role="status">{notice}</p>}

      {lanes.length > 0 && (
        <section className="pub-panel" aria-live="polite">
          <div className="pub-head">
            <div><h2>{!isSending ? "La publicación se detuvo" : nextWaves.length > 0 ? `Publicando: después de estos grupos ${nextWaves.length === 1 ? "falta 1 tanda" : `faltan ${nextWaves.length} tandas`}` : "Publicando…"}</h2>{isSending && <p>Puedes cerrar esta página: sigue saliendo solo.</p>}</div>
            <button className="pub-button is-red" type="button" disabled={busy} onClick={() => void control("stop")}>Detener la publicación</button>
          </div>
          <ul className="pub-lanes">
            {shownLanes.map((first) => {
              const { ticket, left } = first;
              const progress = Math.round(first.step / (first.photos + 1) * 100);
              const failed = first.status === "failed";
              return (
                <li key={ticket} className={failed ? "is-stopped" : undefined}>
                  <strong translate="no">{first.group}</strong>
                  <p><span translate="no">{first.name}</span> · {first.step < first.photos ? first.name === "Video" ? "Enviando el video" : <>Foto {first.step + 1} de {first.photos}</> : "Enviando el texto"} · {left === 1 ? "Es el último." : `Faltan ${left}.`}</p>
                  <div className="pub-track" role="progressbar" aria-valuenow={progress} aria-valuemin={0} aria-valuemax={100} aria-label="Avance de este producto"><i style={{ width: `${Math.max(6, progress)}%` }} /></div>
                  {failed && <>
                    <p className="pub-alert" role="alert">{problems[first.problem ?? ""] ?? problems.rejected}</p>
                    <div className="pub-actions">
                      <button className="pub-button is-blue" type="button" disabled={busy} onClick={() => void control("again", ticket)}>Enviar otra vez</button>
                      <button className="pub-button is-green" type="button" disabled={busy} onClick={() => void control("skip", ticket)}>Saltar y seguir</button>
                      <button className="pub-button is-red" type="button" disabled={busy} onClick={() => void control("stop", ticket)}>Quitar este grupo</button>
                    </div>
                  </>}
                </li>
              );
            })}
          </ul>
          {nextWaves.length > 0 && <ol className="pub-waves" aria-label="Lo que sigue">{nextWaves.map((names, index) => <li key={index}><b>{index === 0 ? "Después" : "Luego"}</b><span translate="no">{names.join(" · ")}</span></li>)}</ol>}
        </section>
      )}

      <section className="pub-panel">
        <div className="pub-head">
          <div><h2>¿En qué grupos se publica?</h2><p>{targets.length === 0 ? "Elige uno, varios o todos." : waves.length === 1 ? targets.length === 1 ? "1 grupo elegido." : `${targets.length} grupos elegidos: sale en todos a la vez.` : `${targets.length} grupos elegidos: sale de 5 en 5, en ${waves.length} tandas, una después de la otra.`}</p></div>
          <div className="pub-actions">
            <button className="pub-button is-green" type="button" disabled={usableGroups.length === 0 || targets.length === usableGroups.length} onClick={() => chooseGroups(usableGroups)}>Elegir todos ({usableGroups.length})</button>
            {targets.length > 0 && <button className="pub-button is-red" type="button" onClick={() => chooseGroups([])}>Quitar todos</button>}
          </div>
        </div>
        <div className="pub-groups" role="group" aria-label="Grupos">
          {postGroups.map(({ key, short }) => {
            const group = groups?.find((one) => one.key === key);
            const usable = group && canPost(group);
            return (
              <button key={key} type="button" aria-pressed={targets.some((one) => one.key === key)} aria-disabled={!usable} onClick={() => group && toggleGroup(group)}>
                <i aria-hidden="true" />
                <strong translate="no">{short}</strong>
                <small>{!group ? "Buscando…" : group.name === null ? "No está en WhaTicket" : usable ? "Listo para publicar" : "Falta que alguien escriba"}</small>
              </button>
            );
          })}
        </div>
        {waves.length > 1 && <ol className="pub-waves" aria-label="En qué orden sale">{waves.map((wave, index) => <li key={wave[0].key}><b>Tanda {index + 1}</b><span translate="no">{wave.map(({ key }) => postGroups.find((one) => one.key === key)?.short).join(" · ")}</span></li>)}</ol>}
        {busyGroups && <p className="pub-wait" role="status">WhaTicket está ocupado. Se busca otra vez solo en unos segundos; no hace falta recargar.</p>}
        {shut && groups && <p className="pub-alert" role="alert">{groups.find(({ key }) => key === shut)?.name === null ? "Ese grupo no aparece en WhaTicket. Revisa que el número de la tienda esté en el grupo y que tenga ese nombre; después, pide que alguien escriba un punto (.) ahí y recarga esta página." : `${openGroup}, y recarga esta página.`}</p>}
      </section>

      <div className="pub-layout">
        <section className="pub-panel">
          <div className="pub-sides pub-modes" role="group" aria-label="Qué se publica">
            <button type="button" aria-pressed={mode === "products"} onClick={() => setMode("products")}>🛍️ Productos</button>
            <button type="button" aria-pressed={mode === "message"} onClick={() => setMode("message")}>✍️ Mensaje nuevo</button>
            <button type="button" aria-pressed={mode === "closing"} onClick={() => setMode("closing")}>👋 Mensaje de cierre</button>
          </div>
          {mode === "message" ? <GroupMessageEditor message={message} onChange={setMessage} /> : mode === "closing" ? <>
          <h2>Mensaje de cierre</h2>
          <p>Salen estos {closingMessages.length} mensajes, en este orden. Cada foto lleva su texto pegado.</p>
          <ol className="pub-closing">{closingMessages.map(({ photo, text }) => (
            <li key={photo}>
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo} alt="" loading="lazy" decoding="async" />
              <pre translate="no">{text}</pre>
            </li>
          ))}</ol>
          </> : <>
          <div className="pub-auto">
            <h2>Publicar automático</h2>
            <p>Di cuántos productos quieres y el sistema los escoge: primero los que nunca se han publicado y, si no alcanzan, los que se publicaron hace más tiempo.</p>
            <div className="pub-amount" role="group" aria-label="Cuántos productos se publican">
              {["10", "20", "30", "50"].map((value) => <button key={value} type="button" aria-pressed={amount === value} onClick={() => setAmount(value)}>{value}</button>)}
              <label>Otra cantidad<input type="number" inputMode="numeric" min={1} max={most} value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
            </div>
            {!isReady ? !errorMessage && <p>Cargando…</p> : lanes.length > 0 ? <p className="pub-note" role="status">Espera a que termine la publicación de ahora, para que no se repita ninguno.</p> : automatic.items.length === 0 ? <p>{count === 0 ? `Escribe una cantidad del 1 al ${most}.` : "No hay mercancía lista para publicar."}</p> : <>
              <p role="status"><strong>{automatic.fresh > 0 && (automatic.fresh === 1 ? "1 sin publicar" : `${automatic.fresh} sin publicar`)}{automatic.fresh > 0 && automatic.items.length > automatic.fresh && " y "}{automatic.items.length > automatic.fresh && `${automatic.items.length - automatic.fresh} que ya se ${automatic.items.length - automatic.fresh === 1 ? "publicó" : "publicaron"}, empezando por lo más viejo`}.</strong>{automatic.items.length < Number(amount) && (Number(amount) > most ? ` Se publican hasta ${most} a la vez.` : " No hay más mercancía lista para publicar.")}</p>
              <div className="pub-actions">
                <button className="pub-button is-main" type="button" disabled={busy || targets.length === 0} onClick={() => void publish(automatic.items.map(({ id }) => id))}>{busy ? "Un momento…" : targets.length === 0 ? "Elige arriba un grupo" : `Publicar ${automatic.items.length === 1 ? "1 producto" : `${automatic.items.length} productos`} en ${targets.length === 1 ? "1 grupo" : `${targets.length} grupos`}`}</button>
                <button className="pub-button" type="button" disabled={busy} onClick={() => setChosen(automatic.items.map(({ id }) => id))}>Ver cuáles son</button>
              </div>
            </>}
          </div>
          <h2>O escoge tú la mercancía</h2>
          <div className="pub-kinds" role="group" aria-label="Tipo de mercancía">
            {(Object.keys(kinds) as Kind[]).map((key) => <button key={key} type="button" data-kind={key} aria-pressed={kind === key} onClick={() => { setKind(key); setLimit(pageSize); }}><i aria-hidden="true">{kinds[key].icon}</i><span>{kinds[key].name}</span>{isReady && <b>{ready.filter(({ product, problem }) => !problem && places[key](product) >= 0).length}</b>}</button>)}
          </div>
          <div className="pub-filters">
            <input type="search" value={search} placeholder="Buscar producto" aria-label="Buscar producto" onChange={(event) => { setSearch(event.target.value); setLimit(pageSize); }} />
            <select value={category} aria-label="Categoría" onChange={(event) => { setCategory(event.target.value); setLimit(pageSize); }}><option value="">Todas las categorías</option>{categories.map((name) => <option key={name} value={name}>{name}</option>)}</select>
            <label><input type="checkbox" role="switch" checked={onlyReady} onChange={(event) => setOnlyReady(event.target.checked)} /> <span>Solo los que se pueden publicar</span></label>
          </div>
          {!isReady ? !errorMessage && <ul className="pub-grid is-loading" aria-label="Cargando…">{Array.from({ length: 8 }, (_, index) => <li key={index} />)}</ul> : shown.length === 0 ? <p className="pub-empty">No hay mercancía así en este momento. Solo se publican los que tienen existencias, los cinco precios y fotos.</p> : <>
            <div className="pub-actions">
              <button className="pub-button" type="button" disabled={selectable.length === 0} onClick={() => setChosen([...new Set([...chosen, ...selectable.map(({ product }) => product.id)])].slice(0, most))}>Elegir todos ({selectable.length})</button>
              {picked.length > 0 && <button className="pub-button is-red" type="button" onClick={() => setChosen([])}>Quitar la selección</button>}
            </div>
            {picked.length > 0 && <ol className="pub-picked" aria-label="Productos elegidos">{picked.map(({ product, photos }) => <li key={product.id}>{/* eslint-disable-next-line @next/next/no-img-element */}<img src={photos[0].url} alt="" loading="lazy" decoding="async" /><span translate="no">{product.name}</span><small>{state.posted[product.id] ? `Publicado: ${shortDate(state.posted[product.id])}` : "Sin publicar"}</small></li>)}</ol>}
            <ul className="pub-grid">
              {shown.slice(0, limit).map(({ product, photos, problem }) => {
                const place = picked.findIndex((one) => one.product.id === product.id);
                return (
                  <li key={product.id}>
                    <button type="button" aria-pressed={place >= 0} aria-disabled={Boolean(problem)} onClick={() => problem ? setRefused(product.id) : setChosen(place >= 0 ? chosen.filter((id) => id !== product.id) : [...chosen, product.id])}>
                      <span className="pub-photo">
                        {/* eslint-disable-next-line @next/next/no-img-element */}
                        {product.photos[0] && <img src={(photos[0] ?? product.photos[0]).url} alt="" loading="lazy" decoding="async" />}
                        {!problem && <small>{photos.length === 1 ? "1 foto" : `${photos.length} fotos`}</small>}
                        {place >= 0 && <span className="pub-place">{place + 1}</span>}
                      </span>
                      <strong translate="no">{product.name}</strong>
                      {problem ? <small className="pub-refused" role={refused === product.id ? "alert" : undefined}>{problem}{refused === product.id && <>. <span>No se puede publicar.</span></>}</small> : <small className="pub-stock">{unitsLeft(product) === 1 ? "Queda 1" : `Quedan ${unitsLeft(product)}`}</small>}
                      {!problem && groupOffer(product) && <small className="pub-offer">En oferta</small>}
                      {state.posted[product.id] && <small>Publicado: {shortDate(state.posted[product.id])}</small>}
                    </button>
                  </li>
                );
              })}
            </ul>
            {shown.length > limit && <button className="pub-button" type="button" onClick={() => setLimit(limit + pageSize)}>Ver más</button>}
          </>}
          </>}
        </section>

        <aside className="pub-side">
          {mode === "products" && <section className="pub-panel">
            <h2>Emojis del título</h2>
            <div className="pub-title">
              <input value={emojis.left} maxLength={24} aria-label="Emoji de la izquierda" onChange={(event) => changeEmojis({ ...emojis, left: event.target.value })} />
              <strong translate="no">{postTitle(preview?.product)}</strong>
              <input value={emojis.right} maxLength={24} aria-label="Emoji de la derecha" onChange={(event) => changeEmojis({ ...emojis, right: event.target.value })} />
            </div>
            <div className="pub-sides" role="group" aria-label="Dónde poner el emoji">
              {(Object.keys(sides) as Side[]).map((key) => <button key={key} type="button" aria-pressed={side === key} onClick={() => setSide(key)}>{sides[key]}</button>)}
            </div>
            {!showsEmojis && <div className="pub-emojis">{someEmojis.map((emoji) => <button key={emoji} type="button" aria-pressed={isChosenEmoji(emoji)} onClick={() => pickEmoji(emoji)}>{emoji}</button>)}</div>}
            {showsEmojis && <EmojiMenu onPick={pickEmoji} isChosen={isChosenEmoji} />}
            <button className="pub-button" type="button" aria-expanded={showsEmojis} onClick={() => setShowsEmojis(!showsEmojis)}>{showsEmojis ? "Cerrar los emojis" : "🔎 Buscar más emojis"}</button>
            {showsEmojis && <p>¿No está el que quieres? Escríbelo o pégalo en las casillas de arriba; pueden ser varios. En Windows, pulsa la tecla Windows y el punto para verlos todos.</p>}
          </section>}
          <section className="pub-phone" aria-label="Así sale en WhatsApp">
            <header><span aria-hidden="true">W</span><div><strong translate="no">{targets[0]?.name ?? "Winkel Grupo Publicación"}</strong><small>{example || mode !== "products" ? "Así sale en WhatsApp" : "Ejemplo de cómo sale"}</small></div></header>
            <div>
              {mode === "closing" ? closingMessages.map(({ photo, text }) => (
                <div key={photo} className="pub-joined">
                  {/* eslint-disable-next-line @next/next/no-img-element */}
                  <img src={photo} alt="" decoding="async" />
                  <pre translate="no">{text}</pre>
                </div>
              )) : shownPost ? <>
                {shownPost.photos.length > 0 && <div className={`pub-shots${shownPost.photos.length === 1 ? " is-one" : ""}`}>
                  {shownPost.photos.slice(0, 4).map((photo, index) => (
                    <span key={photo.url}>{isVideo(photo.url) ? <video src={photo.url} controls playsInline preload="metadata" /> : /* eslint-disable-next-line @next/next/no-img-element */ <img src={photo.url} alt="" decoding="async" />}{index === 3 && shownPost.photos.length > 4 && <b>+{shownPost.photos.length - 4}</b>}</span>
                  ))}
                </div>}
                {shownPost.body.trim() && <pre translate="no">{shownPost.body.trim()}</pre>}
              </> : <p>{mode === "message" ? "Escribe tu mensaje para ver cómo queda." : "Elige un producto para ver su publicación."}</p>}
            </div>
          </section>
        </aside>
      </div>

      {(mode === "closing" || (mode === "message" ? shownPost : picked.length > 0)) && (
        <div className="pub-bar">
          {mode === "products" && <label><input type="checkbox" role="switch" checked={closes && !isClosing} disabled={isClosing} onChange={(event) => setCloses(event.target.checked)} /> <span>{isClosing ? "El mensaje de cierre ya está en la fila" : "Enviar el mensaje de cierre al terminar"}</span></label>}
          <span>{mode === "closing" ? isClosing ? "El mensaje de cierre está saliendo" : "El mensaje de cierre está listo" : mode === "message" ? "Tu mensaje está listo" : picked.length === 1 ? "1 producto elegido" : `${picked.length} productos elegidos`}</span>
          <button type="button" disabled={busy || targets.length === 0 || mode === "closing" && isClosing || mode === "message" && message.uploading > 0} onClick={() => void publish()}>{busy ? "Un momento…" : targets.length === 0 ? "Elige un grupo" : mode === "closing" ? targets.length === 1 ? "Enviar el cierre a 1 grupo" : `Enviar el cierre a ${targets.length} grupos` : targets.length === 1 ? "Publicar en 1 grupo" : `Publicar en ${targets.length} grupos`}</button>
        </div>
      )}
    </div>
  );
}
