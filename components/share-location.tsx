"use client";

import Image from "next/image";
import Link from "next/link";
import { useEffect, useState } from "react";
import AddressSearch from "@/components/address-search";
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
  const [searched, setSearched] = useState(false);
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
      setSearched(false);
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

  const back = () => { setChoosing(false); setPoint(null); setVague(false); setErrorMessage(""); };

  return (
    <main className="spot">
      <Link className="spot-logo" href="/" aria-label={t("Winkel, inicio")}><Image src="/winkel-logo-blanco.svg" alt="Winkel" width={680} height={220} priority /></Link>
      {request === undefined && <><Beacon busy /><p className="spot-lead" role="status">{t("Cargando…")}</p></>}
      {request === "failed" && <><Beacon /><h1>{t("No se pudo abrir")}</h1><p className="spot-lead">{t("Comprueba tu conexión e inténtalo otra vez.")}</p><button className="spot-send" type="button" onClick={() => window.location.reload()}>{t("Reintentar")}</button></>}
      {request === null && <><Beacon /><h1>{t("Este enlace ya no está activo")}</h1><p className="spot-lead">{t("El pedido ya se entregó o cambió. Si todavía lo esperas, escríbenos por WhatsApp.")}</p></>}
      {open && sent && (
        <section className="spot-done">
          <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="m5 12.5 4.5 4.5L19 7.5" /></svg></span>
          <h1>{t("¡Listo, gracias!")}</h1>
          <p className="spot-lead" role="status">{t("Ya tenemos tu ubicación para el pedido N.º {number}. El delivery te llamará al llegar.", { number: open.number })}</p>
          <button className="spot-again" type="button" onClick={() => { setSent(false); back(); }}>{t("Corregir la ubicación")}</button>
        </section>
      )}
      {open && !sent && !choosing && (
        <>
          <Beacon busy={locating} />
          <p className="spot-hello">{t("Hola, {name}", { name: open.name })}</p>
          <h1>{t("Enviar ubicación donde vas a recibir tu pedido N.º {number}", { number: open.number })}</h1>
          {open.sent && <p className="spot-note">{t("Ya tenemos una ubicación tuya. Envía otra solo si cambió.")}</p>}
          <div className="spot-options">
            <button type="button" disabled={locating} onClick={locate}>
              <span aria-hidden="true"><svg viewBox="0 0 24 24"><circle cx="12" cy="12" r="6.5" /><circle className="is-full" cx="12" cy="12" r="2.6" /><path d="M12 2v3.5M12 18.5V22M2 12h3.5M18.5 12H22" /></svg></span>
              <span><b>{t(locating ? "Buscando tu ubicación…" : "Enviar ubicación en tiempo actual")}</b><small>{t("Si ya estás en el lugar de la entrega")}</small></span>
            </button>
            <button type="button" disabled={locating} onClick={() => { setErrorMessage(""); setChoosing(true); }}>
              <span aria-hidden="true"><svg viewBox="0 0 24 24"><path d="M12 21.5s7-6.4 7-11.7a7 7 0 1 0-14 0c0 5.3 7 11.7 7 11.7Z" /><circle className="is-full" cx="12" cy="9.8" r="2.5" /></svg></span>
              <span><b>{t("Fijar ubicación en el mapa con el pin")}</b><small>{t("Busca la dirección escrita o pon el pin tú mismo")}</small></span>
            </button>
          </div>
        </>
      )}
      {open && !sent && choosing && (
        <>
          <button className="spot-back" type="button" onClick={back}>← {t("Volver")}</button>
          <h1 className="is-small">{t(point ? "¿Es aquí?" : "Busca la dirección o toca el mapa")}</h1>
          <p className="spot-lead">{t(point ? searched ? "Mueve el pin hasta la puerta donde vas a recibir." : vague ? "La señal no es exacta. Mueve el pin justo donde vas a recibir." : "Si no, arrastra el pin o toca el lugar correcto." : "Escríbela aquí, o acerca el mapa y toca el lugar.")}</p>
          <AddressSearch near={area} t={t} onPick={(found) => { setPoint(found); setVague(false); setSearched(true); setErrorMessage(""); }} />
          {errorMessage && <p className="spot-error" role="alert">{errorMessage}</p>}
          <div className="spot-map">
            <LocationMap pins={point ? [{ ...point, label: "", title: t("Lugar de la entrega"), kind: "drop" }] : []} center={area ?? { lat: 18.8, lng: -70.2 }} zoom={area ? 13 : 8} onPick={(picked) => { setPoint(picked); setVague(false); setSearched(false); setErrorMessage(""); }} />
            <button type="button" disabled={locating} onClick={locate}>{t(locating ? "Buscando tu ubicación…" : "Mi ubicación actual")}</button>
          </div>
          <button className="spot-send" type="button" disabled={!point || busy} onClick={() => void send()}>{t(busy ? "Enviando…" : "Enviar esta ubicación")}</button>
        </>
      )}
      {open && !sent && !choosing && errorMessage && <p className="spot-error" role="alert">{errorMessage}</p>}
      {open && !sent && <small className="spot-privacy">{t("Winkel la usa solo para entregarte tus pedidos.")}</small>}
    </main>
  );
}

/** El pin con ondas de radar; con "busy" busca más rápido. */
function Beacon({ busy = false }: { busy?: boolean }) {
  return <div className={`spot-beacon${busy ? " is-busy" : ""}`} aria-hidden="true"><i /><i /><i /><span className="drop-pin"><span /></span></div>;
}
