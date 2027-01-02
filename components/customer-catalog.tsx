"use client";

import Image from "next/image";
import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { catalogOrderText, catalogPrice, type CatalogItem, type CatalogOption } from "@/lib/customer-catalog";
import { mergeProducts, sharedMoment, useLiveStore, type StoreChange } from "@/lib/live-store";
import { productLimit } from "@/lib/limits";
import { pesos } from "@/lib/orders";
import { canShareFiles, isApple, photosPerShare, preparePhotos, publishPhotos, savePhotos } from "@/lib/save-photos";
import { wholesaleMinimum } from "@/lib/store-rules";
import { useCustomerPrices } from "@/lib/use-customer-prices";
import { useStoreHere } from "@/lib/use-store-here";
import { whatsappLinks } from "@/lib/whatsapp-links";

const chosenKey = "winkel-catalogo-elegidos";
/** Lo último que mandó, por si al final no salió. */
const sentKey = "winkel-catalogo-enviado";
const minutesToRecover = 60;
/** Ya publicó una vez: no hace falta explicarle cómo. */
const guideKey = "winkel-estado-visto";
const price = (amount: number) => pesos(amount, Number.isInteger(amount) ? 0 : 2);

type Chosen = Record<string, number>;
type Line = { item: CatalogItem; option: CatalogOption; quantity: number };

const sumOf = (item: CatalogItem, chosen: Chosen) => item.options.reduce((sum, option) => sum + (chosen[option.id] ?? 0), 0);

/** Quita lo que ya no hay y baja lo que pasa de lo que queda. */
function fitting(items: CatalogItem[], chosen: Chosen) {
  const kept: Chosen = {};
  for (const item of items) {
    let room = productLimit;
    for (const option of item.options) {
      const wanted = Number(chosen[option.id]);
      const quantity = Number.isInteger(wanted) ? Math.min(wanted, option.stock, room) : 0;
      if (quantity > 0) { kept[option.id] = quantity; room -= quantity; }
    }
  }
  return kept;
}

/** Para mandar el pedido, por el WhatsApp que tenga. */
function SendOrder({ text, onSend }: { text: string; onSend: () => void }) {
  const [copied, setCopied] = useState<"" | "done" | "failed">("");
  const { normal, business } = whatsappLinks(text);
  if (!business) return <a className="cat-send" href={normal} target="_blank" rel="noreferrer" onClick={onSend}>Enviar mi pedido por WhatsApp</a>;
  const copy = () => navigator.clipboard.writeText(text).then(() => { setCopied("done"); onSend(); }, (error: unknown) => { console.warn("No se pudo copiar el pedido.", error); setCopied("failed"); });
  return (
    <div className="cat-ways">
      <h3>¿Cuál WhatsApp usas?</h3>
      <a className="cat-send" href={normal} target="_blank" rel="noreferrer" onClick={onSend}>WhatsApp</a>
      <a className="cat-send is-business" href={business} onClick={onSend}>WhatsApp Business</a>
      <button className="cat-clear" type="button" onClick={() => void copy()}>{copied === "done" ? "✓ Copiado. Pégalo en el chat de Winkel" : copied === "failed" ? "No se pudo copiar" : "¿No se abrió? Copiar mi pedido"}</button>
    </div>
  );
}

function Stepper({ name, quantity, max, onChange }: { name: string; quantity: number; max: number; onChange: (quantity: number) => void }) {
  if (quantity === 0) return <button className="cat-add" type="button" aria-label={`Lo quiero: ${name}`} disabled={max === 0} onClick={() => onChange(1)}>Lo quiero</button>;
  return (
    <span className="cat-stepper">
      <button type="button" aria-label={`Quitar uno de ${name}`} onClick={() => onChange(quantity - 1)}>−</button>
      <strong aria-live="polite">{quantity}</strong>
      <button type="button" aria-label={`Agregar uno de ${name}`} disabled={quantity >= max} onClick={() => onChange(quantity + 1)}>+</button>
    </span>
  );
}

function SaveButton({ name, photos, children }: { name: string; photos: string[]; children: ReactNode }) {
  const [state, setState] = useState<"" | "busy" | "saved" | "again" | "failed">("");
  async function save() {
    setState("busy");
    try {
      const result = await savePhotos(name, photos);
      setState(result === "cancelled" ? "" : result);
      if (result === "saved") window.setTimeout(() => setState((now) => now === "saved" ? "" : now), 3000);
    } catch (error) {
      console.error("No se pudo guardar la foto.", error);
      setState("failed");
    }
  }
  return (
    <button className={`cat-save${state === "saved" ? " is-saved" : ""}`} type="button" disabled={state === "busy"} onClick={() => void save()}>
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 4v11M7 10.5l5 5 5-5M5 20h14" /></svg>
      <span role="status">{state === "busy" ? "Guardando…" : state === "saved" ? "✓ Guardada" : state === "again" ? "Toca otra vez" : state === "failed" ? "No se pudo. Otra vez" : children}</span>
    </button>
  );
}

/** Cómo llegar a su estado desde el menú del teléfono, que tapa la página y a veces esconde WhatsApp. */
function StatusGuide({ count, onStart, onClose }: { count: number; onStart: () => void; onClose: () => void }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialogRef.current?.showModal(); }, []);
  const apple = isApple();
  return (
    <dialog ref={dialogRef} className="cat-sheet cat-guide" aria-label="Publicar en mi estado" onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div>
        <button className="cat-close" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
        <h2>Publicar en tu estado</h2>
        <p className="cat-about">Se abre el menú de tu teléfono con {count === 1 ? "la foto" : `las ${count} fotos`}. Haz esto:</p>
        <ol>
          <li><span><strong>Busca WhatsApp y tócalo</strong>{apple ? "En la fila de aplicaciones, desliza hacia la izquierda hasta verlo." : "Si no lo ves, desliza o toca «Más»."}
            <span className="cat-apps" aria-hidden="true"><i /><i /><i /><b>{apple ? "←" : "→"}</b><i className="is-whatsapp"><svg viewBox="0 0 24 24"><path d="M4 20l1.3-4A8 8 0 1 1 8.2 19L4 20z" /><path d="M9 8.5c0 3.5 3 6.5 6.5 6.5l.8-1.8-2-1-1 1c-1-.5-1.9-1.4-2.4-2.4l1-1-1-2L9 8.5z" /></svg></i></span>
          </span></li>
          <li><span><strong>Elige «Mi estado»</strong>En algunos teléfonos dice «My status».</span></li>
          <li><span><strong>Toca enviar</strong>¡Y listo! Sale publicado.</span></li>
        </ol>
        {apple && <p className="cat-about">💡 ¿No aparece WhatsApp? Al final de esa fila toca «Más» («More»), luego «Editar», y ponlo de primero. Así te sale siempre.</p>}
        <button className="cat-done" type="button" onClick={onStart}>Entendido, abrir el menú</button>
      </div>
    </dialog>
  );
}

/** Sube las fotos solas al estado de WhatsApp del cliente. Si son muchas, por partes. */
function StatusButton({ name, photos, children }: { name: string; photos: string[]; children: ReactNode }) {
  const [state, setState] = useState<"" | "busy" | "saved" | "again" | "failed" | "downloaded">("");
  const [from, setFrom] = useState(0);
  const start = from < photos.length ? from : 0;
  const batch = photos.slice(start, start + photosPerShare);
  const isLast = start + batch.length >= photos.length;
  const [guide, setGuide] = useState(false);
  function press() {
    let known = false;
    try { known = window.localStorage.getItem(guideKey) !== null; } catch { /* En privado: se le explica cada vez. */ }
    if (known || state === "again" || start > 0 || !canShareFiles()) return void publish();
    preparePhotos(batch);
    setGuide(true);
  }
  async function publish() {
    setState("busy");
    try {
      const result = await publishPhotos(name, batch);
      if (result === "saved") try { window.localStorage.setItem(guideKey, "1"); } catch { /* Se le explica otra vez. */ }
      setState(result === "cancelled" ? "" : result);
      if (result === "saved" || result === "downloaded") setFrom(isLast ? 0 : start + batch.length);
      if (result === "saved" && isLast) window.setTimeout(() => setState((now) => now === "saved" ? "" : now), 3000);
    } catch (error) {
      console.error("No se pudieron compartir las fotos.", error);
      setState("failed");
    }
  }
  const range = photos.length > photosPerShare && start > 0 ? `Publicar de la ${start + 1} a la ${start + batch.length}` : null;
  return (
    <div className="cat-status">
      <button className={`cat-save${state === "saved" && !range ? " is-saved" : ""}`} type="button" disabled={state === "busy"} onClick={press}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="9" strokeDasharray="11.5 2.6" /><path d="M12 8.5v7M8.5 12h7" /></svg>
        <span>{state === "busy" ? "Preparando…" : state === "again" ? "✓ Listas: toca otra vez" : state === "failed" ? "No se pudo. Otra vez" : range ?? (state === "saved" ? "✓ Enviadas" : children)}</span>
      </button>
      <small role="status">{state === "busy" || state === "again" ? "Elige WhatsApp y después «Mi estado»." : state === "downloaded" ? "Las guardamos en tu teléfono. Abre WhatsApp, entra a Estados y súbelas." : range ? `Van ${start} de ${photos.length} fotos.` : ""}</small>
      {guide && <StatusGuide count={batch.length} onClose={() => setGuide(false)} onStart={() => { setGuide(false); void publish(); }} />}
    </div>
  );
}

/** Ventana de abajo. El botón de atrás del teléfono la cierra, sin salirse del catálogo. */
function Sheet({ label, onClose, children }: { label: string; onClose: () => void; children: ReactNode }) {
  const dialogRef = useRef<HTMLDialogElement>(null);
  useEffect(() => { dialogRef.current?.showModal(); }, []);
  return (
    <dialog ref={dialogRef} className="cat-sheet" aria-label={label} onCancel={(event) => { event.preventDefault(); onClose(); }} onClick={(event) => { if (event.target === event.currentTarget) onClose(); }}>
      <div>
        <button className="cat-close" type="button" aria-label="Cerrar" onClick={onClose}>×</button>
        {children}
      </div>
    </dialog>
  );
}

export default function CustomerCatalog() {
  useStoreHere("shop");
  const [items, setItems] = useState<CatalogItem[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [chosen, setChosen] = useState<Chosen>({});
  const [category, setCategory] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  /** El artículo abierto, o "lista" con lo elegido. */
  const [open, setOpen] = useState<string | null>(null);
  const chosenRef = useRef(chosen);
  /** Lo que ya mandó: su lista queda vacía, y esto permite recuperarla. */
  const [sent, setSent] = useState<Chosen | null>(null);
  /** Cuándo tocó enviar. La lista se vacía al irse a WhatsApp, no antes: si no se abrió, no pierde nada. */
  const sendingRef = useRef(0);

  const save = useCallback((next: Chosen) => {
    chosenRef.current = next;
    setChosen(next);
    try { window.localStorage.setItem(chosenKey, JSON.stringify(next)); } catch { /* Sin espacio o en privado: vale mientras la página esté abierta. */ }
  }, []);

  /** Cambia cada vez que se actualiza el catálogo, para leer otra vez los precios al por mayor. */
  const [version, setVersion] = useState(0);
  const itemsRef = useRef(items);
  itemsRef.current = items;
  /** "change": lo que avisó la base de datos que cambió. Devuelve si se pudo. */
  const load = useCallback(async (change?: StoreChange) => {
    const shown = itemsRef.current;
    const asked = shown && change?.ids;
    try {
      const response = await fetch(`/api/customer-catalog${change ? `?v=${change.version}${asked ? `&solo=${asked.toSorted().join()}` : ""}` : ""}`, { signal: AbortSignal.timeout(25_000) });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { items: received } = await response.json() as { items: CatalogItem[] };
      const fresh = asked ? mergeProducts(itemsRef.current ?? [], asked, received) : received;
      const kept = fitting(fresh, chosenRef.current);
      const before = Object.values(chosenRef.current).reduce((sum, quantity) => sum + quantity, 0);
      if (Object.values(kept).reduce((sum, quantity) => sum + quantity, 0) < before) setNotice("Algo de lo que elegiste ya se agotó y lo quitamos de tu lista.");
      save(kept);
      setItems(fresh);
      setVersion((now) => now + 1);
      setFailed(false);
      return true;
    } catch (error) {
      console.warn("No se pudo cargar el catálogo.", error);
      // Si ya lo está viendo, se queda como está y se intenta otra vez.
      if (!change) setFailed(true);
      return false;
    }
  }, [save]);
  useLiveStore(load, items !== null);

  useEffect(() => {
    try {
      const saved: unknown = JSON.parse(window.localStorage.getItem(chosenKey) ?? "{}");
      if (saved && typeof saved === "object" && !Array.isArray(saved)) chosenRef.current = saved as Chosen;
    } catch { /* Lo guardado no sirve: empieza vacío. */ }
    try {
      const last = JSON.parse(window.localStorage.getItem(sentKey) ?? "null") as { at: number; chosen: Chosen } | null;
      if (last?.chosen && Date.now() - last.at < minutesToRecover * 60_000) setSent(last.chosen);
    } catch { /* Lo guardado no sirve: no hay nada que recuperar. */ }
    void load();
    const leaves = () => {
      if (document.visibilityState !== "hidden" || Date.now() - sendingRef.current > 60_000) return;
      sendingRef.current = 0;
      const gone = chosenRef.current;
      if (Object.keys(gone).length === 0) return;
      try { window.localStorage.setItem(sentKey, JSON.stringify({ at: Date.now(), chosen: gone })); } catch { /* Se puede recuperar mientras la página esté abierta. */ }
      setSent(gone);
      save({});
    };
    // Al volver de WhatsApp o de otro día, se enseña lo que hay ahora.
    const back = () => { if (document.visibilityState === "visible") void load({ ids: null, version: sharedMoment() }); };
    const closed = () => setOpen(null);
    document.addEventListener("visibilitychange", back);
    document.addEventListener("visibilitychange", leaves);
    window.addEventListener("popstate", closed);
    return () => { document.removeEventListener("visibilitychange", back); document.removeEventListener("visibilitychange", leaves); window.removeEventListener("popstate", closed); };
  }, [load, save]);

  const show = (id: string) => { window.history.pushState(window.history.state, ""); setOpen(id); };
  const close = useCallback(() => window.history.back(), []);
  const setQuantity = (option: string, quantity: number) => {
    const next = { ...chosen };
    if (quantity > 0) next[option] = quantity;
    else delete next[option];
    setNotice("");
    save(next);
  };
  const recover = () => {
    if (!sent || !items) return;
    const kept = fitting(items, sent);
    if (Object.keys(kept).length === 0) setNotice("Lo que habías elegido ya se agotó.");
    save(kept);
    setSent(null);
    try { window.localStorage.removeItem(sentKey); } catch { /* Se borra sola al pasar la hora. */ }
  };
  /** Hasta cuánto puede llegar esa opción, con el máximo por artículo. */
  const maxOf = (item: CatalogItem, option: CatalogOption) => Math.min(option.stock, productLimit - sumOf(item, chosen) + (chosen[option.id] ?? 0));

  const categories = useMemo(() => [...new Set((items ?? []).map((item) => item.category))].sort((one, other) => one.localeCompare(other, "es")), [items]);
  const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
  const words = plain(search).split(/\s+/).filter(Boolean);
  const inCategory = categories.includes(category) ? category : "";
  const listed = (items ?? []).filter((item) => (!inCategory || item.category === inCategory) && words.every((word) => plain(`${item.name} ${item.category} ${item.options.map((option) => option.name).join(" ")}`).includes(word)));
  const lines: Line[] = (items ?? []).flatMap((item) => item.options.flatMap((option) => chosen[option.id] ? [{ item, option, quantity: chosen[option.id] }] : []));
  const units = lines.reduce((sum, line) => sum + line.quantity, 0);
  /** Ya es cliente al por mayor: lo dice el enlace que le mandó Winky. Ve esos precios desde que abre. */
  const [known, setKnown] = useState(false);
  useEffect(() => setKnown(new URLSearchParams(window.location.search).get("precios") === "siempre"), []);
  const { customer, loading: pricing, failed: unpriced } = useCustomerPrices(known ? wholesaleMinimum : units, version);
  const waiting = known && !customer && !unpriced;
  /** Al llegar a 6 cambia todo el catálogo, no solo lo elegido. Quien ya es cliente al por mayor los tiene siempre. */
  const wholesale = customer?.wholesale ? customer : null;
  const always = wholesale !== null && (customer?.price_type === "wholesale" || known);
  /** Lo que cuesta cada uno, según cuántos lleva de ese artículo. */
  const each = (item: CatalogItem) => catalogPrice(item, sumOf(item, chosen), wholesale);
  const total = lines.reduce((sum, line) => sum + line.quantity * each(line.item), 0);
  const missing = wholesaleMinimum - units;
  const retailOnly = customer?.price_type === "retail";
  const later = "Puedes apartar una parte ahora y completar más adelante.";
  const tag = (item: CatalogItem) => {
    // No se enseña el precio al detalle un instante para cambiarlo enseguida.
    if (waiting) return <p className="cat-price" aria-hidden="true"><strong>…</strong></p>;
    const now = each(item);
    const before = now < item.price ? item.before ?? item.price : item.before;
    return <p className={`cat-price${wholesale ? " is-wholesale" : ""}`}><strong>{price(now)}</strong>{before && <s>{price(before)}</s>}{wholesale && <small>Al por mayor</small>}</p>;
  };
  const opened = items?.find((item) => item.id === open);
  useEffect(() => { if (open && open !== "lista" && items && !items.some((item) => item.id === open)) close(); }, [open, items, close]);

  const sentNote = sent && items && units === 0 && (
    <div className="cat-sent" role="status">
      <strong>✓ Tu lista quedó vacía porque ya enviaste tu pedido</strong>
      <p>Winky te contesta por WhatsApp.</p>
      <button className="cat-clear" type="button" onClick={recover}>¿No lo enviaste? Recuperar mi lista</button>
    </div>
  );

  return (
    <main className={`cat${units > 0 ? " has-bar" : ""}`}>
      <header className="cat-head">
        <Image src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} priority />
        <h1>Catálogo disponible</h1>
        <p>Toca lo que te guste, elige la cantidad y envíanos tu pedido.</p>
      </header>

      {items && items.length > 0 && <div className="cat-tools">
        <input type="search" placeholder="Buscar un artículo" aria-label="Buscar un artículo" value={search} onChange={(event) => setSearch(event.target.value)} />
        <div className="cat-tabs" role="group" aria-label="Categorías">
          {["", ...categories].map((name) => <button key={name} type="button" aria-pressed={inCategory === name} onClick={() => setCategory(name)}>{name || "Todo"}</button>)}
        </div>
        <p className={`cat-rate${wholesale ? " is-wholesale" : ""}`} role="status">
          {waiting ? <strong>Buscando tus precios al por mayor…</strong>
            : always ? <><strong>✓ Precios al por mayor</strong>Así te sale todo el catálogo.</>
            : wholesale ? <><strong>✓ Precios al por mayor</strong>{`Ya cambió todo el catálogo. Si bajas de ${wholesaleMinimum} artículos, vuelve al detalle.`}</>
            : retailOnly ? <><strong>Precios al detalle</strong>Es como compra tu cuenta.</>
              : missing <= 0 ? pricing ? <strong>Cambiando a precios al por mayor…</strong> : <><strong>Ya te toca al por mayor</strong>No pudimos cargar esos precios. Winky te confirma el total por WhatsApp.</>
                : <><strong>Estos precios son al detalle</strong>{units === 0 ? `¿Lo quieres al por mayor? Elige ${wholesaleMinimum} artículos, variados o del mismo.` : `Elige ${missing} más y todo te sale al por mayor.`} {later}</>}
        </p>
      </div>}

      {notice && <p className="cat-notice" role="status">{notice}</p>}
      {!open && sentNote}
      {!items && !failed && <p className="cat-empty" role="status">Cargando el catálogo…</p>}
      {!items && failed && <div className="cat-empty" role="alert"><p>No se pudo abrir el catálogo. Revisa tu internet.</p><button className="cat-add" type="button" onClick={() => { setFailed(false); void load(); }}>Intentar otra vez</button></div>}
      {items && listed.length === 0 && <p className="cat-empty">{items.length === 0 ? "Ahora mismo no hay mercancía disponible. Vuelve pronto." : "No encontramos nada con eso."}</p>}

      <ul className="cat-grid">
        {listed.map((item, index) => {
          const [only] = item.options;
          const quantity = sumOf(item, chosen);
          return (
            <li key={item.id} className={quantity > 0 ? "is-chosen" : undefined}>
              <button className="cat-photo" type="button" aria-label={`Ver ${item.name}`} onClick={() => show(item.id)}>
                {item.photos[0] && <Image src={item.photos[0]} alt="" width={600} height={750} sizes="(max-width: 700px) 50vw, 260px" loading={index < 4 ? "eager" : "lazy"} />}
                {item.photos.length > 1 && <em>{item.photos.length} fotos</em>}
                {item.before && <b>Oferta</b>}
              </button>
              <h2>{item.name}</h2>
              {tag(item)}
              {item.options.length === 1
                ? <Stepper name={item.name} quantity={quantity} max={maxOf(item, only)} onChange={(next) => setQuantity(only.id, next)} />
                : <button className="cat-add" type="button" onClick={() => show(item.id)}>{quantity > 0 ? `✓ ${quantity} elegido${quantity === 1 ? "" : "s"}` : "Elegir"}</button>}
              {item.photos[0] && <SaveButton name={item.name} photos={item.photos.slice(0, 1)}>Guardar foto</SaveButton>}
              {item.photos[0] && <StatusButton name={item.name} photos={item.photos}>Publicar en mi estado</StatusButton>}
            </li>
          );
        })}
      </ul>

      {opened && (
        <Sheet label={opened.name} onClose={close}>
          <div className="cat-gallery" tabIndex={0} role="group" aria-label="Fotos">
            {opened.photos.map((photo, index) => <figure key={photo}><Image src={photo} alt={`${opened.name}, foto ${index + 1}`} width={900} height={1125} sizes="(max-width: 700px) 90vw, 520px" /><SaveButton name={`${opened.name}${opened.photos.length > 1 ? ` ${index + 1}` : ""}`} photos={[photo]}>Guardar foto</SaveButton>{opened.photos.length > 1 && <StatusButton name={opened.name} photos={[photo]}>Publicar esta foto en mi estado</StatusButton>}</figure>)}
          </div>
          <h2>{opened.name}</h2>
          {tag(opened)}
          {!wholesale && !waiting && !retailOnly && missing > 0 && <p className="cat-about">Precio al detalle. {units === 0 ? `Elige ${wholesaleMinimum} artículos, variados o del mismo,` : `Elige ${missing} más`} y todo te sale al por mayor.</p>}
          {opened.photos.length > 1 && <SaveButton key={opened.id} name={opened.name} photos={opened.photos}>Guardar las {opened.photos.length} fotos</SaveButton>}
          {opened.photos[0] && <StatusButton key={`estado-${opened.id}`} name={opened.name} photos={opened.photos}>{opened.photos.length > 1 ? `Publicar las ${opened.photos.length} fotos en mi estado` : "Publicar en mi estado"}</StatusButton>}
          {opened.description && <p className="cat-about">{opened.description}</p>}
          <ul className="cat-options">
            {opened.options.map((option) => (
              <li key={option.id}>
                {option.photo ? <Image src={option.photo} alt="" width={64} height={64} /> : <span />}
                <span><strong>{option.name || "Disponible"}</strong><small>{option.stock === 1 ? "Queda 1" : `Quedan ${option.stock}`}</small></span>
                <Stepper name={option.name || opened.name} quantity={chosen[option.id] ?? 0} max={maxOf(opened, option)} onChange={(next) => setQuantity(option.id, next)} />
                {option.photo && opened.options.length > 1 && <StatusButton name={`${opened.name} ${option.name}`} photos={option.photos ?? [option.photo]}>Publicar solo este en mi estado</StatusButton>}
              </li>
            ))}
          </ul>
          <button className="cat-done" type="button" onClick={close}>{sumOf(opened, chosen) > 0 ? "Listo, seguir viendo" : "Volver al catálogo"}</button>
        </Sheet>
      )}

      {open === "lista" && (
        <Sheet label="Lo que elegiste" onClose={close}>
          <h2>{sentNote ? "Pedido enviado" : "Lo que elegiste"}</h2>
          {lines.length === 0 ? <>{sentNote || <p className="cat-about">Tu lista está vacía.</p>}<button className="cat-done" type="button" onClick={close}>Volver al catálogo</button></> : <>
            <ul className="cat-options">
              {lines.map(({ item, option, quantity }) => (
                <li key={option.id}>
                  {option.photo ? <Image src={option.photo} alt="" width={64} height={64} /> : <span />}
                  <span><strong>{item.name}</strong><small>{[option.name, price(each(item) * quantity)].filter(Boolean).join(" · ")}</small></span>
                  <Stepper name={item.name} quantity={quantity} max={maxOf(item, option)} onChange={(next) => setQuantity(option.id, next)} />
                </li>
              ))}
            </ul>
            <p className="cat-total"><span>Total al {wholesale ? "por mayor" : "detalle"}</span><strong>{price(total)}</strong></p>
            {!wholesale && !retailOnly && missing > 0 && <p className="cat-about">Con {wholesaleMinimum} artículos, variados o del mismo, todo te sale al por mayor. Te {missing === 1 ? "falta" : "faltan"} {missing}. {later}</p>}
            {!wholesale && !retailOnly && missing <= 0 && !pricing && <p className="cat-about">Llevas {units} artículos: te toca al por mayor. Winky te confirma el total por WhatsApp.</p>}
            <SendOrder text={catalogOrderText(lines.map(({ item, option, quantity }) => ({ name: item.name, option: option.name, quantity, amount: price(each(item) * quantity) })), price(total), wholesale !== null)} onSend={() => { sendingRef.current = Date.now(); }} />
            <p className="cat-about">Se abre WhatsApp con tu pedido escrito: solo toca enviar. Winky, nuestra asistente, te contesta por ahí para apartártelo.</p>
            <button className="cat-clear" type="button" onClick={() => { save({}); close(); }}>Vaciar la lista</button>
          </>}
        </Sheet>
      )}

      {units > 0 && !open && <button className="cat-bar" type="button" onClick={() => show("lista")}><span><strong>{units} {units === 1 ? "artículo" : "artículos"}</strong>{price(total)} {wholesale ? "al por mayor" : "al detalle"}</span><b>Enviar mi pedido</b></button>}
    </main>
  );
}
