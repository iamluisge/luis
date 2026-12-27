"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import LocationMap from "@/components/location-map";
import { inCountry, placeOf, type Point } from "@/lib/deliveries";
import { isRegionCode, regions, translate, type Language } from "@/lib/i18n";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Request = { name: string; number: number; province: string | null; municipality: string | null; sent: boolean };

/** Lo que abre el cliente desde WhatsApp: manda dónde va a recibir su pedido, sin iniciar sesión. */
export default function ShareLocation({ token }: { token: string }) {
  const [language, setLanguage] = useState<Language>("es");
  const [request, setRequest] = useState<Request | null | "failed">();
  const [point, setPoint] = useState<Point | null>(null);
  const [choosing, setChoosing] = useState(false);
  const [locating, setLocating] = useState(false);
  const [vague, setVague] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const t = (text: string, values?: Record<string, string | number>) => translate(language, text, values);

  useEffect(() => {
    const region = window.localStorage.getItem("winkel-region");
    if (isRegionCode(region)) setLanguage(regions[region].language);
    const supabase = getSupabaseBrowserClient();
    if (!/^[0-9a-f-]{36}$/i.test(token)) return setRequest(null);
    if (!supabase) return setRequest("failed");
    void supabase.rpc("location_request", { p_token: token }).then(({ data, error }) => {
      if (error) console.error("No se pudo abrir la solicitud de ubicación.", error);
      setRequest(error ? "failed" : data as Request | null);
    });
  }, [token]);

  function locate() {
    setErrorMessage("");
    if (!navigator.geolocation) return setErrorMessage(t("Este navegador no puede darte tu ubicación. Márcala en el mapa."));
    setLocating(true);
    navigator.geolocation.getCurrentPosition(({ coords }) => {
      setLocating(false);
      setVague(coords.accuracy > 150);
      setPoint({ lat: coords.latitude, lng: coords.longitude });
      setChoosing(true);
    }, () => {
      setLocating(false);
      setChoosing(true);
      setErrorMessage(t("No pudimos leer tu ubicación. Dale permiso al navegador y activa el GPS, o márcala en el mapa."));
    }, { enableHighAccuracy: true, timeout: 15_000, maximumAge: 0 });
  }

  async function send() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || !point) return;
    if (!inCountry(point)) return setErrorMessage(t("Ese punto está fuera de República Dominicana."));
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("send_location", { p_token: token, p_latitude: point.lat, p_longitude: point.lng });
    setBusy(false);
    if (error) {
      console.error("No se pudo enviar la ubicación.", error);
      return setErrorMessage(t(error.message.includes("WRONG_STATUS") ? "Este pedido ya se entregó o cambió. Escríbenos por WhatsApp." : "No se pudo enviar. Inténtalo otra vez."));
    }
    setSent(true);
  }

  const open = request && request !== "failed" ? request : null;
  const area = open && placeOf({ ...open, latitude: null, longitude: null });

  return (
    <main className="share-location">
      <Link className="share-logo" href="/" aria-label={t("Winkel, inicio")}><Image src="/winkel-logo.png" alt="Winkel" width={875} height={575} priority /></Link>
      {request === undefined && <p role="status">{t("Cargando…")}</p>}
      {request === "failed" && <><h1>{t("No se pudo abrir")}</h1><p>{t("Comprueba tu conexión e inténtalo otra vez.")}</p><button type="button" onClick={() => window.location.reload()}>{t("Reintentar")}</button></>}
      {request === null && <><h1>{t("Este enlace ya no está activo")}</h1><p>{t("El pedido ya se entregó o cambió. Si todavía lo esperas, escríbenos por WhatsApp.")}</p></>}
      {open && sent && <><h1>{t("¡Listo, gracias!")}</h1><p role="status">{t("Ya tenemos tu ubicación para el pedido N.º {number}. El delivery te llamará al llegar.", { number: open.number })}</p><button className="is-light" type="button" onClick={() => setSent(false)}>{t("Corregir la ubicación")}</button></>}
      {open && !sent && (
        <>
          <h1>{t("Hola, {name}", { name: open.name })}</h1>
          <p>{t("¿Dónde vas a recibir tu pedido N.º {number}?", { number: open.number })}</p>
          {open.sent && !choosing && <p className="share-note">{t("Ya tenemos una ubicación tuya. Envía otra solo si cambió.")}</p>}
          {!point && <button type="button" disabled={locating} onClick={locate}>{t(locating ? "Buscando tu ubicación…" : "Estoy ahí ahora: usar mi ubicación")}</button>}
          {!choosing && <button className="is-light" type="button" onClick={() => setChoosing(true)}>{t("No estoy ahí: marcarla en el mapa")}</button>}
          {choosing && (
            <>
              <p className="share-note">{t(point ? vague ? "La señal no es exacta. Toca el mapa justo donde vas a recibir." : "¿El punto está bien? Si no, toca el mapa en el lugar correcto." : "Acerca el mapa y toca el lugar donde vas a recibir.")}</p>
              <LocationMap pins={point ? [{ ...point, label: "●" }] : []} center={area ?? { lat: 18.8, lng: -70.2 }} zoom={area ? 13 : 8} onPick={(picked) => { setPoint(picked); setVague(false); setErrorMessage(""); }} />
              <button type="button" disabled={!point || busy} onClick={() => void send()}>{t(busy ? "Enviando…" : "Enviar esta ubicación")}</button>
              {point && <button className="is-light" type="button" disabled={locating} onClick={locate}>{t("Volver a leer mi ubicación")}</button>}
            </>
          )}
          <small>{t("Winkel la usa solo para entregarte tus pedidos.")}</small>
        </>
      )}
      {errorMessage && <p className="share-error" role="alert">{errorMessage}</p>}
    </main>
  );
}
