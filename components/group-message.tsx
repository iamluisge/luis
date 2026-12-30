"use client";

import { useRef, useState } from "react";
import EmojiMenu from "@/components/emoji-menu";
import { groupPhotoBucket, maxMessage, maxMessagePhotos } from "@/lib/group-post";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type GroupMessage = { body: string; photos: { path: string; url: string }[]; /** Cuántas fotos están subiendo. */ uploading: number };

/** Un mensaje escrito a mano para los grupos, con fotos que no están en el sistema. */
export default function GroupMessageEditor({ message, onChange }: { message: GroupMessage; onChange: (change: (message: GroupMessage) => GroupMessage) => void }) {
  const { uploading } = message;
  const [errorMessage, setErrorMessage] = useState("");
  const [showsEmojis, setShowsEmojis] = useState(false);
  const text = useRef<HTMLTextAreaElement>(null);
  const room = maxMessagePhotos - message.photos.length - uploading;

  async function addPhotos(files: File[]) {
    setErrorMessage("");
    const chosen = files.filter((file) => file.type.startsWith("image/")).slice(0, room);
    if (chosen.length === 0) return;
    onChange((current) => ({ ...current, uploading: current.uploading + chosen.length }));
    const supabase = getSupabaseBrowserClient()!;
    const { data } = await supabase.auth.getSession();
    const photos = await Promise.all(chosen.map(async (file) => {
      try {
        const path = `${data.session!.user.id}/${crypto.randomUUID()}.jpg`;
        const { error } = await supabase.storage.from(groupPhotoBucket).upload(path, await compressPhoto(file, 1600), { contentType: "image/jpeg" });
        if (error) throw error;
        return [{ path, url: supabase.storage.from(groupPhotoBucket).getPublicUrl(path).data.publicUrl }];
      } catch (error) {
        console.error("No se pudo subir una foto para los grupos.", error);
        setErrorMessage("Una foto no se pudo subir. Inténtalo otra vez.");
        return [];
      }
    }));
    onChange((current) => ({ ...current, photos: [...current.photos, ...photos.flat()], uploading: current.uploading - chosen.length }));
  }

  function addEmoji(emoji: string) {
    const [from, to] = [text.current?.selectionStart ?? message.body.length, text.current?.selectionEnd ?? message.body.length];
    onChange((current) => ({ ...current, body: (current.body.slice(0, from) + emoji + current.body.slice(to)).slice(0, maxMessage) }));
    window.requestAnimationFrame(() => text.current?.setSelectionRange(from + emoji.length, from + emoji.length));
  }

  return (
    <div className="pub-message">
      <label htmlFor="group-message">Tu mensaje</label>
      <textarea id="group-message" ref={text} rows={9} maxLength={maxMessage} value={message.body} placeholder="Escribe aquí lo que quieres publicar…" onChange={(event) => { const body = event.target.value; onChange((current) => ({ ...current, body })); }} />
      <button className="pub-button" type="button" aria-expanded={showsEmojis} onClick={() => setShowsEmojis(!showsEmojis)}>{showsEmojis ? "Cerrar los emojis" : "😀 Poner un emoji"}</button>
      {showsEmojis && <EmojiMenu onPick={addEmoji} />}
      <h3>Fotos</h3>
      <ul>
        {message.photos.map((photo, index) => (
          <li key={photo.path}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={photo.url} alt={`Foto ${index + 1}`} />
            <button type="button" aria-label={`Quitar la foto ${index + 1}`} onClick={() => onChange((current) => ({ ...current, photos: current.photos.filter(({ path }) => path !== photo.path) }))}>✕</button>
          </li>
        ))}
        {Array.from({ length: uploading }, (_, index) => <li key={index} className="is-loading" aria-label="Subiendo la foto…" />)}
        {room > 0 && (
          <li>
            <label onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); void addPhotos([...event.dataTransfer.files]); }}>
              <input type="file" accept="image/*" multiple onChange={(event) => { void addPhotos([...event.target.files ?? []]); event.target.value = ""; }} />
              <b aria-hidden="true">+</b><span>Subir foto</span>
            </label>
          </li>
        )}
      </ul>
      {errorMessage && <p className="pub-alert" role="alert">{errorMessage}</p>}
    </div>
  );
}
