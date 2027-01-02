"use client";

import { useEffect, useState, type FormEvent } from "react";
import { createPortal } from "react-dom";
import type { Translate } from "@/lib/i18n";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Con «Mi cuenta» no se sabe qué pasó: hace falta una frase. */
const explains = (text: string) => text.trim().length >= 15 && text.trim().split(/\s+/).length >= 4;
const topics = ["Crear mi cuenta", "Entrar a mi cuenta", "No me llega el código o el correo", "El carrito o mi pedido", "Una foto o un precio", "Otra cosa"];
const maxFiles = 3;
const maxVideoSize = 50 * 1024 * 1024;

/** Botón para contar qué falló, con fotos o videos. Llega a administración. */
export default function ProblemReport({ t }: { t: Translate }) {
  const [open, setOpen] = useState(false);
  const [body, setBody] = useState("");
  const [topic, setTopic] = useState("");
  const [contact, setContact] = useState("");
  /** Con cuenta ya se sabe a quién contestarle; sin ella hace falta un teléfono o correo. */
  const [hasAccount, setHasAccount] = useState(true);
  const [files, setFiles] = useState<File[]>([]);
  const [progress, setProgress] = useState("");
  const [sent, setSent] = useState<{ number: number; missing: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const busy = progress !== "";

  useEffect(() => {
    if (!open || busy) return;
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") setOpen(false); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [busy, open]);

  function choose(list: FileList | null) {
    const chosen = [...list ?? []];
    setErrorMessage("");
    if (chosen.length > maxFiles) return setErrorMessage(t("Elige hasta 3 fotos o videos."));
    if (chosen.some((file) => file.type.startsWith("video/") && file.size > maxVideoSize)) return setErrorMessage(t("El video debe pesar menos de 50 MB. Graba uno más corto."));
    setFiles(chosen);
  }

  async function send(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setErrorMessage("");
    setProgress(t("Enviando…"));
    const { data, error } = await supabase.rpc("report_problem", {
      p_body: `${topic}: ${body.trim()}`, p_contact: contact, p_page: window.location.href, p_device: `${window.innerWidth}×${window.innerHeight} · ${navigator.userAgent}`,
    });
    if (error) {
      console.error("No se pudo enviar el reporte.", error);
      setProgress("");
      return setErrorMessage(t(error.message.includes("TOO_MANY_REPORTS") ? "Ya enviaste varios reportes hoy. Escríbenos por WhatsApp." : "No se pudo enviar. Inténtalo otra vez."));
    }
    const report = data as { id: string; number: number };
    let missing = 0;
    for (const [index, file] of files.entries()) {
      setProgress(t("Subiendo archivo {current} de {total}…", { current: index + 1, total: files.length }));
      try {
        // Las fotos se achican; si el navegador no puede leerla, va como está.
        const content = file.type.startsWith("image/") ? await compressPhoto(file, 1800).catch(() => file) : file;
        const { error: uploadError } = await supabase.storage.from("problem-reports").upload(`${report.id}/${index + 1}`, content, { contentType: content.type });
        if (uploadError) throw uploadError;
      } catch (cause) {
        console.error("No se pudo subir un archivo del reporte.", cause);
        missing += 1;
      }
    }
    // El reporte ya quedó guardado: si el correo falla, la tarea diaria lo reintenta.
    void fetch("/api/problem-reports", { method: "POST", keepalive: true }).catch((cause) => console.error("No se pudo avisar del reporte.", cause));
    setProgress("");
    setBody("");
    setTopic("");
    setFiles([]);
    setSent({ number: report.number, missing });
  }

  return (
    <>
      <button className="problem-button" type="button" onClick={() => {
        setSent(null);
        setErrorMessage("");
        setOpen(true);
        void getSupabaseBrowserClient()?.auth.getSession().then(({ data }) => setHasAccount(Boolean(data.session)));
      }}>{t("¿Algo no funciona? Repórtalo aquí")}</button>
      {/* Fuera del pie de página y del panel de la cuenta: ahí dentro el cuadro saldría recortado. */}
      {open && createPortal(
        <div className="staff-dialog">
          <form role="dialog" aria-modal="true" aria-labelledby="problem-title" onSubmit={(event) => void send(event)}>
            <h2 id="problem-title">{t(sent ? "✓ Reporte enviado" : "Reportar un problema")}</h2>
            {sent ? (
              <>
                <p role="status">{t("Gracias por avisarnos. Tu reporte es el número {number} y ya lo estamos revisando.", { number: sent.number })}</p>
                {sent.missing > 0 && <p className="cart-price-note is-error">{t("Tu mensaje llegó, pero no se pudieron subir todas las fotos o videos.")}</p>}
                <button className="staff-button" type="button" autoFocus onClick={() => setOpen(false)}>{t("Cerrar")}</button>
              </>
            ) : (
              <>
                <label className="staff-field">{t("¿Con qué tienes el problema?")}<select autoFocus required value={topic} onChange={(event) => setTopic(event.target.value)}><option value="" disabled>{t("Elige una opción")}</option>{topics.map((name) => <option key={name} value={name}>{t(name)}</option>)}</select></label>
                <label className="staff-field">{t("Escribe qué está pasando")}<textarea required maxLength={1900} rows={4} aria-describedby="problem-hint" placeholder={t("Por ejemplo: puse mi código y la página me dice que no es correcto.")} value={body} onChange={(event) => setBody(event.target.value)} /></label>
                <p id="problem-hint" className="cart-price-note">{t(body.trim() && !explains(body) ? "Cuéntanos un poco más: qué querías hacer y qué te salió. Así te podemos ayudar." : "Dinos qué querías hacer y qué te salió en la pantalla.")}</p>
                <label className="staff-field">{t("Fotos o videos (opcional, hasta 3)")}<input type="file" multiple accept="image/*,video/*" onChange={(event) => choose(event.target.files)} /></label>
                <label className="staff-field">{t(hasAccount ? "Tu teléfono o correo, por si hay dudas (opcional)" : "Tu teléfono o correo, para contestarte")}<input required={!hasAccount} minLength={7} maxLength={120} autoComplete="tel" value={contact} onChange={(event) => setContact(event.target.value)} /></label>
                {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
                <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy || !topic || !explains(body) || !hasAccount && contact.trim().length < 7}>{progress || t("Enviar")}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setOpen(false)}>{t("Cancelar")}</button></div>
              </>
            )}
          </form>
        </div>, document.body)}
    </>
  );
}
