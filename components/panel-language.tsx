"use client";

import { useEffect, useRef, useState } from "react";
import CountryFlag from "@/components/country-flag";
import { regionCodes, regions, type Language } from "@/lib/i18n";
import { chooseRegion, useLanguage, useRegion } from "@/lib/language";
import { translatorFor, type Dictionary } from "@/lib/panel-translate";

const load: Record<Exclude<Language, "es">, () => Promise<{ default: Dictionary }>> = {
  en: () => import("@/lib/panel-texts/en.json"),
  ht: () => import("@/lib/panel-texts/ht.json"),
};
const attributes = ["placeholder", "aria-label", "title", "alt", "data-missing", "data-label", "label"];
/** Lo que se imprime es para el cliente y sale siempre en español, y lo que alguien escribió no se toca. */
const printed = ".staff-print, .print-page, [translate=no]:not(html)";
const untouched = `${printed}, textarea, script, style`;

/** Pone el panel en el idioma de la banderita. Cambia el texto ya puesto en la pantalla, y lo vuelve a hacer cada vez que algo cambia, antes de que se vea. */
export function PanelTranslation() {
  const language = useLanguage();

  useEffect(() => {
    document.documentElement.lang = language;
    if (language === "es") return;
    let stop = () => {};
    let active = true;
    load[language]().then(({ default: dictionary }) => {
      if (!active) return;
      const translate = translatorFor(language, dictionary);
      const texts = new Map<Text, { from: string; to: string }>();
      const named = new Map<Element, Map<string, { from: string; to: string }>>();
      const { confirm } = window;

      function text(node: Text) {
        const now = node.data;
        if (texts.get(node)?.to === now || node.parentElement?.closest(untouched)) return;
        const to = translate(now);
        if (to === now) return void texts.delete(node);
        // El valor de una opción es su propio texto si no tiene otro: se fija antes de cambiarlo.
        const option = node.parentElement;
        if (option instanceof HTMLOptionElement && (!option.hasAttribute("value") || texts.has(node) && option.dataset.fixed)) {
          option.setAttribute("value", now);
          option.dataset.fixed = "si";
        }
        texts.set(node, { from: now, to });
        node.data = to;
      }
      function attribute(element: Element, name: string) {
        const now = element.getAttribute(name);
        const saved = named.get(element);
        if (!now || saved?.get(name)?.to === now || element.closest(printed)) return;
        const to = translate(now);
        if (to === now) return void saved?.delete(name);
        named.set(element, (saved ?? new Map<string, { from: string; to: string }>()).set(name, { from: now, to }));
        element.setAttribute(name, to);
      }
      function all(root: Node) {
        if (root instanceof Text) return text(root);
        if (!(root instanceof Element)) return;
        const walker = document.createTreeWalker(root, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT);
        for (let node: Node | null = root; node; node = walker.nextNode()) {
          if (node instanceof Text) text(node);
          else for (const name of attributes) if ((node as Element).hasAttribute(name)) attribute(node as Element, name);
        }
      }

      const watch = new MutationObserver((changes) => {
        for (const change of changes) {
          if (change.type === "characterData") text(change.target as Text);
          else if (change.type === "attributes") attribute(change.target as Element, change.attributeName!);
          else change.addedNodes.forEach(all);
        }
        // Lo que ya salió de la pantalla no se guarda.
        if (texts.size > 4000) for (const node of texts.keys()) if (!node.isConnected) texts.delete(node);
        if (named.size > 2000) for (const element of named.keys()) if (!element.isConnected) named.delete(element);
      });
      all(document.body);
      watch.observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true, attributeFilter: attributes });
      window.confirm = (message) => confirm.call(window, translate(String(message ?? "")));
      stop = () => {
        watch.disconnect();
        window.confirm = confirm;
        for (const [node, { from, to }] of texts) if (node.data === to) node.data = from;
        for (const [element, names] of named) for (const [name, { from, to }] of names) if (element.getAttribute(name) === to) element.setAttribute(name, from);
      };
    }).catch((error: unknown) => console.error("No se pudo cargar el idioma del panel.", error));
    return () => { active = false; stop(); };
  }, [language]);

  return null;
}

/** La banderita del panel: la misma elección que en la tienda. */
export function PanelLanguage() {
  const region = useRegion();
  const [open, setOpen] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    const outside = (event: MouseEvent) => { if (event.target instanceof Node && !box.current?.contains(event.target)) setOpen(false); };
    const escape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    document.addEventListener("mousedown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("mousedown", outside); document.removeEventListener("keydown", escape); };
  }, [open]);
  return (
    <div className="region-selector panel-language" ref={box} translate="no">
      <button className="staff-icon-button" type="button" aria-label={`Idioma: ${regions[region].languageName}`} aria-haspopup="menu" aria-expanded={open} aria-controls="panel-language-menu" onClick={() => setOpen(!open)}><CountryFlag country={region} /></button>
      {open && (
        <div className="region-menu" id="panel-language-menu" role="menu" aria-label="Idioma">
          {regionCodes.map((code) => (
            <button className="region-option" type="button" role="menuitemradio" aria-checked={region === code} key={code} onClick={() => { chooseRegion(code); setOpen(false); }}>
              <CountryFlag country={code} />
              <span lang={regions[code].language}>{regions[code].name} <small>{regions[code].languageName}</small></span>
              {region === code && <span className="region-check" aria-hidden="true">✓</span>}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
