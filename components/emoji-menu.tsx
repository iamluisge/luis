"use client";

import { useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { emojiGroups } from "@/lib/emojis";

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Como se dicen aquí algunas cosas. */
const alsoCalled: Record<string, string> = {
  "🏷️": "oferta precio descuento rebaja", "🔥": "oferta caliente", "💥": "oferta explosion", "🚨": "oferta alerta sirena", "🆕": "nuevo nueva coleccion", "✨": "nuevo brillo", "🛍️": "tienda compras funda", "👜": "cartera",
  "👚": "blusa", "👕": "poloche camiseta", "👖": "jean pantalon", "🩴": "chancleta", "👟": "tenis", "👠": "tacos", "🧢": "gorra", "📦": "paquete envio", "🚚": "envio delivery", "🏍️": "motor", "🛵": "motor pasola", "🚗": "carro", "🚙": "carro yipeta", "🚕": "carro", "🛻": "camioneta", "💵": "dinero cuarto", "💰": "dinero cuarto", "☎️": "llamar", "📱": "celular", "🇩🇴": "dominicana rd", "🇭🇹": "haiti",
};
type Named = [emoji: string, words: string][];
let names: Promise<Named> | null = null;
/** Los nombres pesan: solo se traen cuando alguien busca. */
const loadNames = () => names ??= import("@/lib/emoji-names.json").then((file) => file.default as Named).catch((error) => { names = null; throw error; });

/** Todos los emojis, por grupos y con buscador en español. */
export default function EmojiMenu({ onPick, isChosen }: { onPick: (emoji: string) => void; isChosen?: (emoji: string) => boolean }) {
  const [search, setSearch] = useState("");
  const [named, setNamed] = useState<Named | null>(null);
  const [failed, setFailed] = useState(false);
  const words = plain(search).split(/\s+/).filter(Boolean);
  const found = words.length === 0 || !named ? [] : named.flatMap(([emoji, name]) => {
    const all = `${name} ${alsoCalled[emoji] ?? ""}`.split(" ");
    if (!words.every((word) => all.some((one) => one.startsWith(word)))) return [];
    // Primero el que se llama justo así.
    return [{ emoji, place: all.indexOf(words[0]) === 0 ? 0 : alsoCalled[emoji]?.split(" ").includes(words[0]) ? 1 : all[0].startsWith(words[0]) ? 2 : 3 }];
  }).sort((one, other) => one.place - other.place).slice(0, 120).map(({ emoji }) => emoji);
  const buttons = (emojis: string[]) => <div className="pub-emojis">{emojis.map((emoji) => <button key={emoji} type="button" aria-pressed={isChosen?.(emoji)} onClick={() => onPick(emoji)}>{emoji}</button>)}</div>;

  function look() {
    setFailed(false);
    loadNames().then(setNamed, (error: unknown) => { reportBackground("No se pudo cargar el buscador de emojis.", error); setFailed(true); });
  }
  return (
    <div className="pub-emoji-menu">
      <input type="search" value={search} placeholder="Busca un emoji: corazón, zapato, fuego…" aria-label="Buscar un emoji" onFocus={look} onChange={(event) => { setSearch(event.target.value); if (!named) look(); }} />
      <div>
        {words.length === 0 ? emojiGroups.map((group) => <section key={group.name}><h3>{group.name}</h3>{buttons(group.emojis)}</section>)
          : failed ? <p role="alert">No se pudo cargar el buscador. Escríbelo otra vez.</p>
            : !named ? <p>Buscando…</p>
              : found.length === 0 ? <p>No hay un emoji con ese nombre. Prueba con otra palabra.</p> : buttons(found)}
      </div>
    </div>
  );
}
