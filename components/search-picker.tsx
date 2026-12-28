"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Una lista larga en la que se escribe para buscar. Lo escrito solo cuenta si se elige uno de la lista, o si es su nombre completo. */
export default function SearchPicker({ label, name, options, value, placeholder, searching, empty, required = true, disabled = false, onChange }: {
  label: ReactNode;
  /** El nombre de la lista para quien no la ve. */
  name: string;
  options: { id: string; name: string }[];
  value: string;
  /** Lo que dice cuando no hay nada elegido. */
  placeholder: string;
  /** Lo que dice al abrirla, si no es lo mismo. */
  searching?: string;
  empty: string;
  required?: boolean;
  disabled?: boolean;
  onChange: (id: string) => void;
}) {
  const id = useId();
  /** Lo que se está buscando. Sin valor: la lista está cerrada. */
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const chosen = options.find((option) => option.id === value);
  const words = plain(search ?? "").split(/\s+/).filter(Boolean);
  const found = search === null ? [] : options.filter((option) => words.every((word) => plain(option.name).includes(word)));
  const isOpen = search !== null;

  useEffect(() => { if (isOpen) listRef.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active, isOpen]);

  function open() {
    setSearch("");
    setActive(Math.max(0, options.findIndex((option) => option.id === value)));
  }

  function choose(option: { id: string } | undefined) {
    if (!option) return;
    if (option.id !== value) onChange(option.id);
    setSearch(null);
  }

  /** Quien escribió el nombre completo y siguió al otro campo ya lo eligió. */
  function leave() {
    const exact = found.filter((option) => plain(option.name) === plain(search ?? "").trim());
    if (exact.length === 1) choose(exact[0]);
    else setSearch(null);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) open();
      else setActive((current) => Math.max(0, Math.min(found.length - 1, current + (event.key === "ArrowDown" ? 1 : -1))));
    } else if (event.key === "Enter" && isOpen) {
      // Elige, sin enviar el formulario.
      event.preventDefault();
      choose(found[active]);
    } else if (event.key === "Escape" && isOpen) {
      event.stopPropagation();
      setSearch(null);
    }
  }

  return (
    <div className="search-picker">
      <label>{label}
        <input
          required={required}
          disabled={disabled}
          role="combobox"
          autoComplete="off"
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && found[active] ? `${id}-${active}` : undefined}
          placeholder={isOpen && searching ? searching : chosen?.name ?? placeholder}
          value={search ?? chosen?.name ?? ""}
          onFocus={open}
          onClick={() => { if (!isOpen) open(); }}
          onChange={(event) => { setSearch(event.target.value); setActive(0); }}
          onBlur={leave}
          onKeyDown={onKeyDown}
        />
      </label>
      {isOpen && (
        // Tocar la lista no le quita el cursor al buscador.
        <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={name} onMouseDown={(event) => event.preventDefault()}>
          {found.map((option, index) => (
            <li key={option.id} id={`${id}-${index}`} role="option" aria-selected={option.id === value} className={index === active ? "is-active" : undefined} onMouseMove={() => setActive(index)} onClick={() => choose(option)}>{option.name}</li>
          ))}
          {found.length === 0 && <li className="is-empty">{empty}</li>}
        </ul>
      )}
    </div>
  );
}
