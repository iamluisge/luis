"use client";

import { useRef, useState } from "react";
import EmojiMenu from "@/components/emoji-menu";
import { groupPhotoBucket, isVideo, maxMessage, maxMessagePhotos, maxVideoBytes } from "@/lib/group-post";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type GroupMessage = { body: string; photos: { path: string; url: string }[]; /** Cuántas fotos y videos están subiendo. */ uploading: number };

/** Un mensaje escrito a mano para los grupos, con fotos o un video que no están en el sistema. */
export default function GroupMessageEditor({ message, onChange }: { message: GroupMessage; onChange: (change: (message: GroupMessage) => GroupMessage) => void }) {
  const { uploading } = message;
  const [errorMessage, setErrorMessage] = useState("");
  const [showsEmojis, setShowsEmojis] = useState(false);
  const [sendingVideo, setSendingVideo] = useState(false);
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

  const hasVideo = sendingVideo || message.photos.some(({ path }) => isVideo(path));
  async function addVideo(file: File | undefined) {
    if (!file || hasVideo || room <= 0) return;
    setErrorMessage("");
    if (file.type !== "video/mp4") return setErrorMessage("Ese video no está en MP4, que es el que acepta WhatsApp. Mándatelo por WhatsApp, descárgalo de ahí y súbelo: así queda en MP4.");
    if (file.size > maxVideoBytes) return setErrorMessage(`Ese video pesa ${Math.ceil(file.size / 1048576)} MB y WhatsApp acepta hasta 16. Mándatelo por WhatsApp, descárgalo de ahí y súbelo: así pesa menos.`);
    setSendingVideo(true);
    onChange((current) => ({ ...current, uploading: current.uploading + 1 }));
    let added: GroupMessage["photos"] = [];
    try {
      const supabase = getSupabaseBrowserClient()!;
      const { data } = await supabase.auth.getSession();
      const path = `${data.session!.user.id}/${crypto.randomUUID()}.mp4`;
      const { error } = await supabase.storage.from(groupPhotoBucket).upload(path, file, { contentType: "video/mp4" });
      if (error) throw error;
      added = [{ path, url: supabase.storage.from(groupPhotoBucket).getPublicUrl(path).data.publicUrl }];
    } catch (error) {
      console.error("No se pudo subir el video para los grupos.", error);
      setErrorMessage(/mime type|maximum allowed size/i.test(error instanceof Error ? error.message : "") ? "Falta un paso: ejecuta en Supabase el archivo 20270101130000_group_video.sql." : "El video no se pudo subir. Inténtalo otra vez.");
    }
    onChange((current) => ({ ...current, photos: [...current.photos, ...added], uploading: current.uploading - 1 }));
    setSendingVideo(false);
  }

  /** Lo que se suelta encima puede traer fotos y un video. */
  function addFiles(files: File[]) {
    void addPhotos(files);
    void addVideo(files.find((file) => file.type.startsWith("video/")));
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
      <h3>Fotos y video</h3>
      <ul>
        {message.photos.map((photo, index) => (
          <li key={photo.path}>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            {isVideo(photo.path) ? <video src={photo.url} muted playsInline preload="metadata" aria-label="Video" /> : <img src={photo.url} alt={`Foto ${index + 1}`} />}
            <button type="button" aria-label={isVideo(photo.path) ? "Quitar el video" : `Quitar la foto ${index + 1}`} onClick={() => onChange((current) => ({ ...current, photos: current.photos.filter(({ path }) => path !== photo.path) }))}>✕</button>
          </li>
        ))}
        {Array.from({ length: uploading }, (_, index) => <li key={index} className="is-loading" aria-label="Subiendo…" />)}
        {room > 0 && (
          <li>
            <label onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles([...event.dataTransfer.files]); }}>
              <input type="file" accept="image/*" multiple onChange={(event) => { void addPhotos([...event.target.files ?? []]); event.target.value = ""; }} />
              <b aria-hidden="true">+</b><span>Subir foto</span>
            </label>
          </li>
        )}
        {room > 0 && !hasVideo && (
          <li>
            <label onDragOver={(event) => event.preventDefault()} onDrop={(event) => { event.preventDefault(); addFiles([...event.dataTransfer.files]); }}>
              <input type="file" accept="video/*" onChange={(event) => { void addVideo(event.target.files?.[0]); event.target.value = ""; }} />
              <b aria-hidden="true">🎬</b><span>Subir video</span>
            </label>
          </li>
        )}
      </ul>
      {sendingVideo && <p className="pub-wait" role="status">Subiendo el video… No cierres esta página.</p>}
      {errorMessage && <p className="pub-alert" role="alert">{errorMessage}</p>}
    </div>
  );
}
