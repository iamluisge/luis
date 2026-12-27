"use client";

import { useEffect, useId, useRef, useState, type KeyboardEvent } from "react";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** La lista de suplidores, para escribir y buscar. Lo escrito solo cuenta si se elige uno de la lista. */
export default function SupplierPicker({ label, suppliers, value, onChange }: {
  label: string;
  suppliers: { id: string; name: string }[];
  value: string;
  onChange: (id: string) => void;
}) {
  const id = useId();
  /** Lo que se está buscando. Sin valor: la lista está cerrada. */
  const [search, setSearch] = useState<string | null>(null);
  const [active, setActive] = useState(0);
  const listRef = useRef<HTMLUListElement>(null);
  const chosen = suppliers.find((supplier) => supplier.id === value);
  const words = plain(search ?? "").split(/\s+/).filter(Boolean);
  const found = search === null ? [] : suppliers.filter(({ name }) => words.every((word) => plain(name).includes(word)));
  const isOpen = search !== null;

  useEffect(() => { if (isOpen) listRef.current?.children[active]?.scrollIntoView({ block: "nearest" }); }, [active, isOpen]);

  function choose(supplier: { id: string } | undefined) {
    if (!supplier) return;
    onChange(supplier.id);
    setSearch(null);
  }

  function onKeyDown(event: KeyboardEvent) {
    if (event.key === "ArrowDown" || event.key === "ArrowUp") {
      event.preventDefault();
      if (!isOpen) { setSearch(""); setActive(0); }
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
    <div className="supplier-picker">
      <label>{label}
        <input
          required
          role="combobox"
          autoComplete="off"
          aria-expanded={isOpen}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-activedescendant={isOpen && found[active] ? `${id}-${active}` : undefined}
          placeholder={chosen?.name ?? "Escribe para buscar el suplidor"}
          value={search ?? chosen?.name ?? ""}
          onFocus={() => { setSearch(""); setActive(0); }}
          onClick={() => { if (!isOpen) { setSearch(""); setActive(0); } }}
          onChange={(event) => { setSearch(event.target.value); setActive(0); }}
          onBlur={() => setSearch(null)}
          onKeyDown={onKeyDown}
        />
      </label>
      {isOpen && (
        // Tocar la lista no le quita el cursor al buscador.
        <ul ref={listRef} id={`${id}-list`} role="listbox" aria-label={label} onMouseDown={(event) => event.preventDefault()}>
          {found.map((supplier, index) => (
            <li key={supplier.id} id={`${id}-${index}`} role="option" aria-selected={supplier.id === value} className={index === active ? "is-active" : undefined} onMouseMove={() => setActive(index)} onClick={() => choose(supplier)}>{supplier.name}</li>
          ))}
          {found.length === 0 && <li className="is-empty">No hay ningún suplidor con ese nombre.</li>}
        </ul>
      )}
    </div>
  );
}
