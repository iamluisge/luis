"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import ColorCircle from "@/components/color-circle";
import { fetchRetry } from "@/lib/fetch-retry";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { colorName, colorSamples, matchingColors } from "@/lib/colors";

type Kind = "color" | "size" | "design";
export type ProductOptionsValue = {
  /** null: todavía no se ha elegido. []: el producto es uno solo, sin opciones. */
  kinds: Kind[] | null;
  color: string[];
  design: string[];
  size: string[];
  sizeType: string;
  /** Las fotos van por color; si no viene por color, van por diseño. */
  photos: Record<string, File[]>;
  /** Se subieron todas juntas y no se supo de cuál son. */
  unplaced: File[];
};

export const emptyOptions: ProductOptionsValue = { kinds: null, color: [], design: [], size: [], sizeType: "", photos: {}, unplaced: [] };

export const maxPhotos = 8;
export const maxTotalPhotos = 50;
export const maxPhotoSize = 8 * 1024 * 1024;
const photoTypes: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const kindNames: Record<Kind, string> = { color: "Color", size: "Talla", design: "Diseño" };
const maxDesigns = 50;
const range = (from: number, to: number, step = 1) => Array.from({ length: (to - from) / step + 1 }, (_, index) => String(from + index * step));
/** «S/M» y «L/XL» son de los conjuntos que traen dos tallas en una. «Talla única» es lo mismo que «One size». */
export const clothingSizes = ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "S/M", "L/XL", "Talla única"];
const sizeTypes: Record<string, string[]> = {
  "Ropa (S, M, L, XL)": clothingSizes,
  "Pantalones (28, 30, 32…)": range(26, 46),
  "Calzado de adulto (35 a 46)": range(35, 46),
  "Calzado de niño (18 a 35)": range(18, 35),
  "Ropa de bebé (meses)": ["0-3 meses", "3-6 meses", "6-9 meses", "9-12 meses", "12-18 meses", "18-24 meses"],
  "Ropa de niño (2 a 16)": range(2, 16, 2),
  "Cama": ["Twin", "Full", "Queen", "King"],
  "Otra medida": [],
};

/** El tipo de talla que tiene todas esas, o «Otra medida». */
export const sizeTypeOf = (sizes: string[]) => Object.keys(sizeTypes).find((name) => sizes.every((size) => sizeTypes[name].includes(size))) ?? "Otra medida";

export function photoExtension(file: File) {
  return photoTypes[file.type];
}

const same = (first: string, second: string) => first.toLocaleLowerCase("es") === second.toLocaleLowerCase("es");
const active = (value: ProductOptionsValue, kind: Kind) => value.kinds?.includes(kind) ? value[kind] : [""];

export function variantsOf(value: ProductOptionsValue) {
  return active(value, "color").flatMap((color) => active(value, "design").flatMap((design) => active(value, "size").map((size) => ({
    color, design, size,
  }))));
}

export function photoGroupsOf(value: ProductOptionsValue) {
  return active(value, value.kinds?.includes("color") ? "color" : "design");
}

/** Lo primero que falta para que el producto quede completo, o "" si no falta nada. */
export function optionsProblem(value: ProductOptionsValue) {
  if (!value.kinds) return "Marca si el producto viene por color, talla o diseño, o si es uno solo.";
  if (value.kinds.includes("color") && value.color.length === 0) return "Agrega los colores del producto.";
  if (value.kinds.includes("design") && value.design.length === 0) return "Agrega los diseños del producto.";
  if (value.kinds.includes("size") && value.size.length === 0) return "Elige las tallas del producto.";
  if (variantsOf(value).length > 250) return "Hay demasiadas combinaciones. Reduce los colores, diseños o tallas.";
  if (value.unplaced.length > 0 && !value.kinds.includes("color") && !value.kinds.includes("design")) return `Solo caben ${maxPhotos} fotos. Quita las que sobran.`;
  if (value.unplaced.length > 0) return "Hay fotos sin ubicar: dinos de cuál es cada una, o quítalas.";
  const groups = photoGroupsOf(value);
  const noPhoto = groups.filter((group) => !value.photos[group]?.length);
  if (noPhoto.length > 0) return noPhoto[0] ? `Falta la foto de: ${noPhoto.join(", ")}.` : "Agrega al menos una foto del producto.";
  if (groups.reduce((total, group) => total + value.photos[group].length, 0) > maxTotalPhotos) return "Puedes subir hasta 50 fotos por producto.";
  return "";
}

function Photo({ file, label, onRemove, places, onMove }: { file: File; label: string; onRemove: () => void; places: string[]; onMove: (group: string) => void }) {
  const [url, setUrl] = useState("");
  useEffect(() => {
    const created = URL.createObjectURL(file);
    setUrl(created);
    return () => URL.revokeObjectURL(created);
  }, [file]);
  return (
    <span className="option-photo">
      {url && <Image src={url} alt={label} width={64} height={64} unoptimized />}
      <button type="button" aria-label={`Quitar ${label}`} onClick={onRemove}>×</button>
      {places.length > 0 && <select value="" aria-label={`Mover ${label}`} onChange={(event) => onMove(event.target.value)}><option value="" disabled>Mover</option>{places.map((place) => <option key={place}>{place}</option>)}</select>}
    </span>
  );
}

function AddOption({ label, placeholder, onAdd }: { label: string; placeholder: string; onAdd: (names: string[]) => void }) {
  const [text, setText] = useState("");
  function add() {
    const names = text.split(",").map((name) => name.trim().replace(/\s+/g, " ")).filter(Boolean);
    setText("");
    if (names.length > 0) onAdd(names.map((name) => name.charAt(0).toLocaleUpperCase("es") + name.slice(1)));
  }
  return (
    <div className="option-add">
      <label>{label}
        <input
          value={text}
          maxLength={60}
          placeholder={placeholder}
          enterKeyHint="done"
          onChange={(event) => setText(event.target.value)}
          onBlur={add}
          onKeyDown={(event) => {
            if (event.key !== "Enter") return;
            event.preventDefault();
            add();
          }}
        />
      </label>
      <button className="staff-button is-light" type="button" onClick={add}>Agregar</button>
    </div>
  );
}

function AddColor({ used, onAdd }: { used: string[]; onAdd: (names: string[]) => void }) {
  const [text, setText] = useState("");
  const [open, setOpen] = useState(false);
  const [position, setPosition] = useState(-1);
  const matches = matchingColors(text, used);
  const showing = open && matches.length > 0;

  function add(names: string[]) {
    setText("");
    setOpen(false);
    setPosition(-1);
    if (names.length > 0) onAdd(names.map(colorName));
  }
  const addTyped = () => add(text.split(",").filter((name) => name.trim()));

  return (
    <div className="option-add">
      <label>Colores
        <input
          role="combobox"
          aria-expanded={showing}
          aria-controls="menu-colores"
          aria-autocomplete="list"
          aria-activedescendant={showing && position >= 0 ? `color-${position}` : undefined}
          autoComplete="off"
          value={text}
          maxLength={60}
          placeholder="Escribe un color y elígelo"
          enterKeyHint="done"
          onClick={() => setOpen(true)}
          onChange={(event) => { setText(event.target.value); setOpen(true); setPosition(-1); }}
          onBlur={() => {
            // Una letra suelta no es un color: solo se agrega lo que ya no tiene sugerencias.
            setOpen(false);
            if (text.trim() && (matches.length === 0 || colorName(text) in colorSamples)) addTyped();
          }}
          onKeyDown={(event) => {
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              setOpen(true);
              if (matches.length > 0) setPosition((current) => event.key === "ArrowDown" ? (current + 1) % matches.length : current <= 0 ? matches.length - 1 : current - 1);
            } else if (event.key === "Escape") setOpen(false);
            else if (event.key === "Enter") {
              event.preventDefault();
              if (showing && position >= 0) add([matches[position]]);
              else addTyped();
            }
          }}
        />
      </label>
      <button className="staff-button is-light" type="button" onClick={addTyped}>Agregar</button>
      {showing && (
        // Sin esto el campo perdería el foco antes de registrar el toque.
        <ul className="color-menu" id="menu-colores" role="listbox" aria-label="Colores" onMouseDown={(event) => event.preventDefault()}>
          {matches.map((name, index) => (
            <li
              key={name}
              id={`color-${index}`}
              role="option"
              aria-selected={index === position}
              ref={index === position ? (item) => item?.scrollIntoView({ block: "nearest" }) : undefined}
              onClick={() => add([name])}
            >
              <span style={{ background: colorSamples[name] }} aria-hidden="true" />{name}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

function AddDesigns({ used, onAdd, onError }: { used: string[]; onAdd: (names: string[]) => void; onError: (message: string) => void }) {
  const [count, setCount] = useState("");
  let next = 1;
  while (used.includes(`Diseño ${next}`)) next += 1;

  function addUpTo() {
    if (!count) return;
    const total = Number(count);
    if (!Number.isInteger(total) || total < 1 || total > maxDesigns) return onError(`Escribe un número del 1 al ${maxDesigns}.`);
    onError("");
    setCount("");
    onAdd(Array.from({ length: total }, (_, index) => `Diseño ${index + 1}`));
  }

  return (
    <>
      <div className="option-add">
        <label>¿Cuántos diseños tiene?
          <input
            type="number"
            inputMode="numeric"
            min="1"
            max={maxDesigns}
            step="1"
            placeholder="Escribe el número y pulsa Enter"
            value={count}
            onChange={(event) => setCount(event.target.value)}
            onKeyDown={(event) => {
              if (event.key !== "Enter") return;
              event.preventDefault();
              addUpTo();
            }}
          />
        </label>
        <button className="staff-button is-light" type="button" onClick={addUpTo}>Agregar</button>
      </div>
      {used.length < maxDesigns && <button className="staff-button is-light option-next" type="button" onClick={() => onAdd([`Diseño ${next}`])}>+ Diseño {next}</button>}
    </>
  );
}

export default function ProductOptions({ value, onChange, onError }: {
  value: ProductOptionsValue;
  onChange: (change: (current: ProductOptionsValue) => ProductOptionsValue) => void;
  onError: (message: string) => void;
}) {
  const kinds = value.kinds ?? [];
  const byColor = kinds.includes("color");
  const byDesign = kinds.includes("design");
  const bySize = kinds.includes("size");
  const groups = !byColor && !byDesign && bySize && value.size.length === 0 && !value.photos[""]?.length ? [] : photoGroupsOf(value);
  const presets = sizeTypes[value.sizeType] ?? [];
  const [sorting, setSorting] = useState(0);
  const [sorted, setSorted] = useState("");
  const byWhat = byColor ? "color" : "diseño";

  /** Pone cada foto en su grupo; las que no caben o no tienen grupo siguen por ubicar. */
  function place(current: ProductOptionsValue, files: File[], places: (string | null)[]) {
    const photos = { ...current.photos };
    const open = photoGroupsOf(current);
    const placed = new Set<File>();
    files.forEach((file, index) => {
      // La quitaron mientras se organizaban.
      if (!current.unplaced.includes(file)) return;
      const group = open.find((name) => name && same(name, places[index] ?? ""));
      if (!group || (photos[group]?.length ?? 0) >= maxPhotos) return;
      photos[group] = [...(photos[group] ?? []), file];
      placed.add(file);
    });
    return { ...current, photos, unplaced: current.unplaced.filter((file) => !placed.has(file)) };
  }

  /** La inteligencia artificial separa por color o por diseño unas fotos que están por ubicar. */
  async function sortPhotos(base: ProductOptionsValue, files: File[]) {
    onError("");
    setSorted("");
    setSorting(files.length);
    const kind = base.kinds?.includes("color") ? "color" : "design";
    const names = base[kind];
    try {
      const body = new FormData();
      body.append("kind", kind);
      for (const name of names) body.append("group", name);
      for (const [index, name] of names.entries()) {
        const sample = base.photos[name]?.[0];
        if (!sample) continue;
        body.append("sample", await compressPhoto(sample, 448), "ejemplo.jpg");
        body.append("sampleGroup", String(index));
      }
      for (const file of files) body.append("photo", await compressPhoto(file, 512), "foto.jpg");
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetchRetry("/api/product-photo-groups", { method: "POST", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body });
      const result = await response?.json().catch(() => null) as { names?: string[]; places?: (string | null)[]; error?: string } | null;
      if (!response?.ok || !result?.names || !result.places) throw new Error(result?.error ?? "No se pudieron organizar las fotos.");
      // Los que ya estaban se quedan como se escribieron; si apareció otro modelo, se agrega.
      const named = (name: string) => kind === "color" && !names.includes(name) ? colorName(name) : name;
      const places = result.places.map((name) => name && named(name));
      add(kind, result.names.map(named).filter((name) => names.includes(name) || places.includes(name)));
      onChange((current) => place(current, files, places));
      const placed = places.filter(Boolean);
      const found = new Set(placed).size;
      const groupName = kind === "color" ? found === 1 ? "color" : "colores" : found === 1 ? "diseño" : "diseños";
      setSorted(`✓ ${placed.length} de ${files.length} ${files.length === 1 ? "foto organizada" : "fotos organizadas"} en ${found} ${groupName}. Míralas abajo: si alguna no va ahí, pulsa «Mover».`);
    } catch (error) {
      console.warn("No se pudieron organizar las fotos.", error);
      onError(`${error instanceof Error && !(error instanceof TypeError) ? error.message : "No se pudieron organizar las fotos."} Tus fotos están en «Por ubicar»: pulsa «Organizar otra vez» o ponlas a mano.`);
    }
    setSorting(0);
  }

  /** Recoge todas las fotos y las vuelve a repartir según cómo viene el producto. */
  function regroup(kinds: Kind[] | null) {
    const all = [...Object.values(value.photos).flat(), ...value.unplaced];
    const single = kinds !== null && !kinds.includes("color") && !kinds.includes("design");
    const base: ProductOptionsValue = { ...value, kinds, photos: single && all.length > 0 ? { "": all.slice(0, maxPhotos) } : {}, unplaced: single ? all.slice(maxPhotos) : all };
    setSorted("");
    onChange(() => base);
    if (kinds && !single && all.length > 0) void sortPhotos(base, all);
  }

  function uploadTogether(files: File[]) {
    if (files.some((file) => !photoExtension(file) || file.size > maxPhotoSize)) return onError("Usa fotos JPG, PNG, WebP o AVIF de hasta 8 MB cada una.");
    const already = Object.values(value.photos).reduce((total, list) => total + list.length, value.unplaced.length);
    if (already + files.length > maxTotalPhotos) return onError(`Puedes subir hasta ${maxTotalPhotos} fotos por producto.`);
    if (value.kinds && !byColor && !byDesign) return addPhotos("", files);
    onError("");
    const base = { ...value, unplaced: [...value.unplaced, ...files] };
    onChange(() => base);
    if (value.kinds) void sortPhotos(base, files);
  }

  function movePhoto(from: string | null, position: number, to: string) {
    if ((value.photos[to]?.length ?? 0) >= maxPhotos) return onError(`Puedes poner hasta ${maxPhotos} fotos en cada opción.`);
    onError("");
    onChange((current) => {
      const list = from === null ? current.unplaced : current.photos[from] ?? [];
      const rest = list.filter((_, index) => index !== position);
      const moved = from === null ? { ...current, unplaced: rest } : { ...current, photos: { ...current.photos, [from]: rest } };
      return { ...moved, photos: { ...moved.photos, [to]: [...(moved.photos[to] ?? []), list[position]] } };
    });
  }

  function chooseKinds(next: Kind[] | null) {
    const groupedBy = (list: Kind[] | null) => !list ? "" : list.includes("color") ? "color" : list.includes("design") ? "design" : "single";
    if (groupedBy(next) === groupedBy(value.kinds)) onChange((current) => ({ ...current, kinds: next }));
    else regroup(next);
  }

  function toggleKind(kind: Kind) {
    const next = kinds.includes(kind) ? kinds.filter((item) => item !== kind) : [...kinds, kind];
    chooseKinds(next.length > 0 ? next : null);
  }

  function add(kind: Kind, names: string[]) {
    onChange((current) => {
      const list = [...current[kind]];
      for (const name of names) if (!list.some((item) => same(item, name))) list.push(name);
      if (kind === "design") list.sort((first, second) => first.localeCompare(second, "es", { numeric: true }));
      return { ...current, [kind]: list };
    });
  }

  function remove(kind: Kind, name: string) {
    onChange((current) => {
      const photos = { ...current.photos };
      if (kind !== "size") delete photos[name];
      return { ...current, [kind]: current[kind].filter((item) => item !== name), photos };
    });
  }

  function toggleSize(size: string) {
    if (value.size.includes(size)) return remove("size", size);
    onChange((current) => {
      const chosen = [...current.size, size];
      return { ...current, size: [...presets.filter((item) => chosen.includes(item)), ...chosen.filter((item) => !presets.includes(item))] };
    });
  }

  function addPhotos(group: string, files: File[]) {
    if (files.some((file) => !photoExtension(file) || file.size > maxPhotoSize)) return onError("Usa fotos JPG, PNG, WebP o AVIF de hasta 8 MB cada una.");
    if ((value.photos[group]?.length ?? 0) + files.length > maxPhotos) return onError(`Puedes poner hasta ${maxPhotos} fotos en cada opción.`);
    onError("");
    onChange((current) => ({ ...current, photos: { ...current.photos, [group]: [...(current.photos[group] ?? []), ...files] } }));
  }

  const chips = (kind: Kind) => (
    <div className="option-chips">
      {value[kind].map((name) => <span className="option-chip" key={name}>{name}<button type="button" aria-label={`Quitar ${name}`} onClick={() => remove(kind, name)}>×</button></span>)}
    </div>
  );

  return (
    <fieldset className="inventory-fieldset product-options">
      <legend>Opciones y fotos (obligatorio)</legend>
      <p>¿Cómo viene este producto? Marca todo lo que le aplique.</p>
      <div className="option-choices">
        {(Object.keys(kindNames) as Kind[]).map((kind) => (
          <button key={kind} type="button" aria-pressed={kinds.includes(kind)} disabled={sorting > 0} onClick={() => toggleKind(kind)}>Por {kindNames[kind].toLowerCase()}</button>
        ))}
        <button type="button" aria-pressed={value.kinds?.length === 0} disabled={sorting > 0} onClick={() => chooseKinds([])}>Es uno solo</button>
      </div>

      {bySize && (
        <div className="option-block">
          <label>Tipo de talla
            <select value={value.sizeType} onChange={(event) => onChange((current) => ({ ...current, sizeType: event.target.value, size: [] }))}>
              <option value="" disabled>Elige el tipo de talla</option>
              {Object.keys(sizeTypes).map((name) => <option key={name}>{name}</option>)}
            </select>
          </label>
          {value.sizeType && (
            <>
              {presets.length > 0 && (
                <div className="option-choices" role="group" aria-label="Tallas">
                  {presets.map((size) => <button key={size} type="button" aria-pressed={value.size.includes(size)} onClick={() => toggleSize(size)}>{size}</button>)}
                </div>
              )}
              <AddOption label={presets.length > 0 ? "¿Otra talla?" : "Talla o medida"} placeholder="Escríbela y pulsa Enter" onAdd={(names) => add("size", names)} />
              {value.size.some((size) => !presets.includes(size)) && chips("size")}
            </>
          )}
        </div>
      )}
      {byDesign && (
        <div className="option-block">
          <AddDesigns used={value.design} onAdd={(names) => add("design", names)} onError={onError} />
          {byColor && chips("design")}
        </div>
      )}
      {byColor && (
        <div className="option-block">
          <AddColor used={value.color} onAdd={(names) => add("color", names)} />
        </div>
      )}

      <div className={`option-together${sorting ? " is-working" : ""}`}>
        <label>{sorting ? `Organizando ${sorting} ${sorting === 1 ? "foto" : "fotos"}…` : <span>Subir todas las fotos juntas<small>{byColor || byDesign ? `La IA las organiza sola: juntas solo las del mismo ${byColor ? "color y dibujo" : "diseño"}` : value.kinds ? `Hasta ${maxPhotos} fotos` : "La IA las organiza sola por diseño o por color"}</small></span>}
          <input
            type="file"
            multiple
            disabled={sorting > 0}
            accept={Object.keys(photoTypes).join(",")}
            onChange={(event) => {
              const files = Array.from(event.currentTarget.files ?? []);
              event.currentTarget.value = "";
              if (files.length > 0) uploadTogether(files);
            }}
          />
        </label>
        <p role="status">{sorting ? "Puede tardar un minuto. No cierres esta página." : sorted || (!value.kinds && value.unplaced.length > 0 ? <strong>{value.unplaced.length === 1 ? "Ya está tu foto." : `Ya están tus ${value.unplaced.length} fotos.`} Ahora marca arriba cómo viene: por color, por diseño o si es uno solo.</strong> : "Elige todas las fotos de una vez. No tienes que subirlas una por una.")}</p>
        {(byColor || byDesign) && !sorting && (value.unplaced.length > 0 || groups.some((group) => value.photos[group]?.length)) && <button className="staff-button is-light" type="button" onClick={() => regroup(value.kinds)}>Organizar otra vez</button>}
      </div>
      {value.unplaced.length > 0 && (
        <section className="option-row is-unplaced" aria-label="Fotos por ubicar">
          <header><strong>{!value.kinds ? "Tus fotos" : sorting ? "Organizando…" : byColor || byDesign ? "Por ubicar" : "Sobran: quítalas"}</strong><span className="option-state">{value.unplaced.length === 1 ? "1 foto" : `${value.unplaced.length} fotos`}</span></header>
          <div className="option-photos">
            {value.unplaced.map((file, index) => <Photo key={`${file.name}-${file.lastModified}-${index}`} file={file} label={`foto ${index + 1} por ubicar`} places={groups.filter(Boolean)} onMove={(to) => movePhoto(null, index, to)} onRemove={() => onChange((current) => ({ ...current, unplaced: current.unplaced.filter((_, position) => position !== index) }))} />)}
          </div>
        </section>
      )}

      {value.kinds && groups.map((group) => {
        const photos = value.photos[group] ?? [];
        const ready = photos.length > 0;
        const details = [byColor && byDesign && value.design.length > 0 && `Diseños: ${value.design.join(", ")}`, bySize && value.size.length > 0 && `Tallas: ${value.size.join(", ")}`].filter(Boolean);
        return (
          <section className="option-row" key={group} aria-label={group || "Producto"}>
            <header>
              {byColor && <ColorCircle name={group} photo={photos[0]} />}
              <strong>{group || "Producto"}</strong>
              <span className={ready ? "option-state is-ready" : "option-state"}>{ready ? "Completo" : "Falta foto"}</span>
              {group && <button type="button" aria-label={`Quitar ${group}`} onClick={() => remove(byColor ? "color" : "design", group)}>Quitar</button>}
            </header>
            <div className="option-photos">
              {photos.map((file, index) => (
                <Photo key={`${file.name}-${file.lastModified}-${index}`} file={file} label={`foto ${index + 1} de ${group || "producto"}`} places={groups.filter((name) => name && name !== group)} onMove={(to) => movePhoto(group, index, to)} onRemove={() => onChange((current) => ({ ...current, photos: { ...current.photos, [group]: current.photos[group].filter((_, position) => position !== index) } }))} />
              ))}
              {photos.length < maxPhotos && (
                <label className="option-upload">+ Foto
                  <input
                    type="file"
                    multiple
                    accept={Object.keys(photoTypes).join(",")}
                    aria-label={`Agregar fotos de ${group || "producto"}`}
                    onChange={(event) => {
                      const files = Array.from(event.currentTarget.files ?? []);
                      event.currentTarget.value = "";
                      if (files.length > 0) addPhotos(group, files);
                    }}
                  />
                </label>
              )}
            </div>
            {details.length > 0 && <p>{details.join(" · ")}</p>}
          </section>
        );
      })}
    </fieldset>
  );
}
