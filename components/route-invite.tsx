"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import { isRegionCode, regions, translate, type Language } from "@/lib/i18n";
import { itemName } from "@/lib/orders";
import type { RouteReply } from "@/lib/reminders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Invite = { name: string; number: number; units: number; open: boolean; reply: RouteReply | null; items: { product_name: string; option_name: string; quantity: number }[] };
const thanks: Record<RouteReply, string> = {
  yes: "Anotamos que deseas recibir tu pedido N.º {number}. Una vendedora te escribirá por WhatsApp para finalizarlo.",
  more: "Anotamos que quieres agregar algo a tu pedido N.º {number}. Una vendedora te escribirá por WhatsApp.",
  no: "Está bien. Tu apartado N.º {number} sigue guardado hasta su fecha de vencimiento.",
};

/** Lo que abre el cliente desde WhatsApp el día en que se confirma su ruta: sí, no o algo más. */
export default function RouteInvite({ token }: { token: string }) {
  const [language, setLanguage] = useState<Language>("es");
  const [invite, setInvite] = useState<Invite | null | "failed">();
  const [reply, setReply] = useState<RouteReply | null>(null);
  const [adding, setAdding] = useState(false);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const t = (text: string, values?: Record<string, string | number>) => translate(language, text, values);

  useEffect(() => {
    const region = window.localStorage.getItem("winkel-region");
    if (isRegionCode(region)) setLanguage(regions[region].language);
    const supabase = getSupabaseBrowserClient();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return setInvite(null);
    if (!supabase) return setInvite("failed");
    void supabase.rpc("route_invite", { p_token: token }).then(({ data, error }) => {
      if (error) console.error("No se pudo abrir el aviso de la ruta.", error);
      const found = data as Invite | null;
      setInvite(error ? "failed" : found);
      setReply(found?.open ? found.reply : null);
    });
  }, [token]);

  async function answer(next: RouteReply) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("answer_route_invite", { p_token: token, p_reply: next, p_note: next === "more" ? note : null });
    setBusy(false);
    if (error) {
      console.error("No se pudo enviar la respuesta.", error);
      return setErrorMessage(t(error.message.includes("WRONG_STATUS") ? "Este pedido ya cambió. Escríbenos por WhatsApp." : "No se pudo enviar. Inténtalo otra vez."));
    }
    setReply(next);
    setAdding(false);
  }

  const open = invite && invite !== "failed" ? invite : null;
  return (
    <main className="share-location">
      <Link className="share-logo" href="/" aria-label={t("Winkel, inicio")}><Image src="/winkel-logo.svg" alt="Winkel" width={680} height={220} priority /></Link>
      {invite === undefined && <p role="status">{t("Cargando…")}</p>}
      {invite === "failed" && <><h1>{t("No se pudo abrir")}</h1><p>{t("Comprueba tu conexión e inténtalo otra vez.")}</p><button type="button" onClick={() => window.location.reload()}>{t("Reintentar")}</button></>}
      {invite === null && <><h1>{t("Este enlace ya no está activo")}</h1><p>{t("Tu pedido ya se finalizó o cambió. Si tienes dudas, escríbenos por WhatsApp.")}</p></>}
      {open && !open.open && <><h1>{t("Hola, {name}", { name: open.name })}</h1><p>{t("Los pedidos de tu zona ya se prepararon. Escríbenos por WhatsApp para enviarte tu apartado N.º {number} en la próxima ruta.", { number: open.number })}</p></>}
      {open?.open && reply && <><h1>{t("¡Listo, gracias!")}</h1><p role="status">{t(thanks[reply], { number: open.number })}</p><button className="is-light" type="button" onClick={() => setReply(null)}>{t("Cambiar mi respuesta")}</button></>}
      {open?.open && !reply && (
        <>
          <h1>{t("Hola, {name}", { name: open.name })}</h1>
          <p>{t("Hoy estamos preparando los pedidos de tu zona. ¿Deseas recibir tu apartado N.º {number} en esta entrega?", { number: open.number })}</p>
          <ul className="invite-items">{open.items.map((item) => <li key={itemName(item)}>{item.quantity} × {itemName(item)}</li>)}</ul>
          {adding ? (
            <>
              <label className="staff-field">{t("¿Qué deseas agregar?")}<textarea autoFocus rows={3} maxLength={300} value={note} onChange={(event) => setNote(event.target.value)} /></label>
              <button type="button" disabled={busy || !note.trim()} onClick={() => void answer("more")}>{t(busy ? "Enviando…" : "Enviar")}</button>
              <button className="is-light" type="button" onClick={() => setAdding(false)}>{t("Volver")}</button>
            </>
          ) : (
            <>
              <button type="button" disabled={busy} onClick={() => void answer("yes")}>{t("Sí, quiero recibirlo")}</button>
              <button className="is-light" type="button" disabled={busy} onClick={() => setAdding(true)}>{t("Sí, pero quiero agregar algo más")}</button>
              <button className="is-light" type="button" disabled={busy} onClick={() => void answer("no")}>{t("No por ahora")}</button>
            </>
          )}
        </>
      )}
      {errorMessage && <p className="share-error" role="alert">{errorMessage}</p>}
    </main>
  );
}
