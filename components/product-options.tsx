"use client";

import Image from "next/image";
import { useEffect, useState } from "react";
import ColorCircle from "@/components/color-circle";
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
};

export const emptyOptions: ProductOptionsValue = { kinds: null, color: [], design: [], size: [], sizeType: "", photos: {} };

const maxPhotos = 8;
const maxPhotoSize = 8 * 1024 * 1024;
const photoTypes: Record<string, string> = { "image/jpeg": "jpg", "image/png": "png", "image/webp": "webp", "image/avif": "avif" };
const kindNames: Record<Kind, string> = { color: "Color", size: "Talla", design: "Diseño" };
const maxDesigns = 50;
const range = (from: number, to: number, step = 1) => Array.from({ length: (to - from) / step + 1 }, (_, index) => String(from + index * step));
const sizeTypes: Record<string, string[]> = {
  "Ropa (S, M, L, XL)": ["XS", "S", "M", "L", "XL", "2XL", "3XL", "4XL", "Única"],
  "Pantalones (28, 30, 32…)": range(26, 46),
  "Calzado de adulto (35 a 46)": range(35, 46),
  "Calzado de niño (18 a 35)": range(18, 35),
  "Ropa de bebé (meses)": ["0-3 meses", "3-6 meses", "6-9 meses", "9-12 meses", "12-18 meses", "18-24 meses"],
  "Ropa de niño (2 a 16)": range(2, 16, 2),
  "Cama": ["Twin", "Full", "Queen", "King"],
  "Otra medida": [],
};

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
  const groups = photoGroupsOf(value);
  const noPhoto = groups.filter((group) => !value.photos[group]?.length);
  if (noPhoto.length > 0) return noPhoto[0] ? `Falta la foto de: ${noPhoto.join(", ")}.` : "Agrega al menos una foto del producto.";
  if (groups.reduce((total, group) => total + value.photos[group].length, 0) > 50) return "Puedes subir hasta 50 fotos por producto.";
  return "";
}

function Photo({ file, label, onRemove }: { file: File; label: string; onRemove: () => void }) {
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
  const groups = !byColor && !byDesign && bySize && value.size.length === 0 ? [] : photoGroupsOf(value);
  const presets = sizeTypes[value.sizeType] ?? [];

  function toggleKind(kind: Kind) {
    onChange((current) => {
      const chosen = current.kinds ?? [];
      const next = chosen.includes(kind) ? chosen.filter((item) => item !== kind) : [...chosen, kind];
      return { ...current, kinds: next.length > 0 ? next : null };
    });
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
      <legend>Opciones y fotos</legend>
      <p>¿Cómo viene este producto? Marca todo lo que le aplique.</p>
      <div className="option-choices">
        {(Object.keys(kindNames) as Kind[]).map((kind) => (
          <button key={kind} type="button" aria-pressed={kinds.includes(kind)} onClick={() => toggleKind(kind)}>Por {kindNames[kind].toLowerCase()}</button>
        ))}
        <button type="button" aria-pressed={value.kinds?.length === 0} onClick={() => onChange((current) => ({ ...current, kinds: [] }))}>Es uno solo</button>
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
                <Photo key={`${file.name}-${file.lastModified}-${index}`} file={file} label={`foto ${index + 1} de ${group || "producto"}`} onRemove={() => onChange((current) => ({ ...current, photos: { ...current.photos, [group]: current.photos[group].filter((_, position) => position !== index) } }))} />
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
