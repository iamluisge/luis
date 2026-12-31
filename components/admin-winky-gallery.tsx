"use client";

import { useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { arrive, bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyFigure from "@/components/winky-figure";
import WinkyRunner from "@/components/winky-runner";
import WinkyStage from "@/components/winky-stage";
import { reportBackground } from "@/lib/background-error";
import { currentDayPart, firstNameOf, greetingOf, welcomesOf } from "@/lib/greeting";
import type { Language } from "@/lib/i18n";
import { emptyCartLines } from "@/lib/winky-cart";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { allArrivals, arrivalNames, saveOff, type Arrival } from "@/lib/winky-arrivals";

const languages: [Language, string][] = [["es", "Español"], ["en", "Inglés"], ["ht", "Criollo"]];

const whenShown: Partial<Record<Arrival, string>> = {
  policia: "Así sale cuando alguien lleva 5 minutos sin actividad.",
  violin: "Así sale cuando un cliente lleva 1 minuto con el carrito vacío, y después cada 5 minutos si sigue vacío.",
  anonuevo: "Así les sale a cada cliente y a cada persona del equipo, una sola vez, del 1 al 10 de enero.",
  megafono: "Así le sale a cada cliente, una sola vez, cuando hay ofertas nuevas.",
  fiesta: "Así sale cuando un cliente finaliza su pedido.",
  carrito: "Así sale cuando el carrito está vacío y el cliente pone algo.",
};

/** Son parte de un aviso que no puede faltar: el pedido enviado, el código cancelado y quien no está trabajando. */
const fixed: Arrival[] = ["fiesta", "policia"];

/** El dueño ve todas las llegadas de Winky y oye todas sus bienvenidas y sus mensajes por el carrito vacío, sin esperar a que salgan solas. */
export default function AdminWinkyGallery() {
  const { isOwner, name } = useStaff();
  const { say, hush, audible, talking } = useWinkyVoice();
  const [playing, setPlaying] = useState<{ arrival: Arrival; turn: number; seen: boolean } | null>(null);
  const [language, setLanguage] = useState<Language>("es");
  const [heard, setHeard] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  /** Las desactivadas; vacío mientras no se sepa. */
  const [off, setOff] = useState<string[] | null>(null);
  const [saving, setSaving] = useState<Arrival | null>(null);
  const turnRef = useRef(0);
  useEffect(() => {
    if (!isOwner) return;
    void getSupabaseBrowserClient()!.rpc("winky_off").then(({ data, error }) => {
      if (error) { reportBackground("No se pudo saber qué animaciones están desactivadas.", error); return setErrorMessage("No se pudo saber qué animaciones están desactivadas. Recarga la página."); }
      saveOff(data as string[]);
      setOff(data as string[]);
    });
  }, [isOwner]);
  useEffect(() => () => { turnRef.current += 1; }, []);
  if (!isOwner) return <p>Solo el administrador principal puede ver esta página.</p>;

  function stop() {
    turnRef.current += 1;
    hush();
    setPlaying(null);
    setHeard(null);
  }

  function watch(arrival: Arrival) {
    stop();
    const turn = turnRef.current;
    setPlaying({ arrival, turn, seen: false });
    void arrive({ arrival, active: () => turn === turnRef.current, audible, say, show: () => setPlaying({ arrival, turn, seen: true }) });
  }

  async function turnOff(arrival: Arrival, isOff: boolean) {
    setSaving(arrival);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("set_winky_off", { p_arrival: arrival, p_off: isOff });
    setSaving(null);
    if (error) { console.error("No se pudo cambiar la animación.", error); return setErrorMessage("No se pudo guardar el cambio. Inténtalo otra vez."); }
    saveOff(data as string[]);
    setOff(data as string[]);
  }

  const welcome = (index: number) => fetch("/api/greeting", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ piece: "welcome", part: currentDayPart(), language, turn: index }) })
    .then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.blob(); });
  const emptyCart = (index: number) => fetchVoice({ cart: "empty", turn: index + 1, language });

  async function listen(text: string, fetchIt: () => Promise<Blob>) {
    stop();
    setErrorMessage("");
    const turn = turnRef.current;
    setHeard(text);
    try {
      const voice = fetchIt();
      voice.catch(() => {});
      await audible();
      if (turn === turnRef.current) await say([bark, { source: voice }]);
    } catch (error) {
      console.error("No se pudo oír el mensaje.", error);
      if (turn === turnRef.current) setErrorMessage("No se pudo oír ese mensaje. Inténtalo otra vez.");
    }
    if (turn === turnRef.current) setHeard(null);
  }

  const languageButtons = <div className="staff-form-buttons">{languages.map(([code, label]) => <button className={`staff-button${code === language ? "" : " is-light"}`} type="button" aria-pressed={code === language} key={code} onClick={() => { stop(); setLanguage(code); }}>{label}</button>)}</div>;
  const messages = (texts: string[], fetchIt: (index: number) => Promise<Blob>) => (
    <ol>
      {texts.map((text, index) => (
        <li key={text} className={heard === text ? "is-on" : undefined}>
          <span lang={language} translate="no">{text}</span>
          {heard === text ? <><WinkyFigure talking={talking} /><button className="staff-button" type="button" onClick={stop}>Parar</button></> : <button className="staff-button is-light" type="button" onClick={() => void listen(text, () => fetchIt(index))}>Escuchar</button>}
        </li>
      ))}
    </ol>
  );

  return (
    <>
      <div className="staff-heading"><h1>Animaciones y mensajes de Winky</h1></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card winky-gallery">
        <h2>Animaciones: {allArrivals.length}</h2>
        <p>Pulsa una para verla en grande y con su sonido. Las que desactives dejan de salir para todos, y puedes volver a activarlas cuando quieras.</p>
        {off && off.length > 0 && <p><b>Desactivadas: {off.length}</b></p>}
        <ul>
          {allArrivals.map((arrival) => <li key={arrival} className={off?.includes(arrival) ? "is-off" : undefined}><button type="button" disabled={playing !== null && !playing.seen} onClick={() => watch(arrival)}><span aria-hidden="true"><WinkyRunner arrival={arrival} /></span><strong>{arrivalNames[arrival]}</strong></button>{fixed.includes(arrival) ? <small>Siempre activa: es parte de un aviso</small> : <button className="winky-switch" type="button" role="switch" aria-checked={!off?.includes(arrival)} aria-label={arrivalNames[arrival]} disabled={off === null || saving !== null} onClick={() => void turnOff(arrival, !off?.includes(arrival))}><i aria-hidden="true" />{off?.includes(arrival) ? "Desactivada" : "Activa"}</button>}</li>)}
        </ul>
      </section>
      <section className="staff-card winky-hellos">
        <h2>Bienvenidas: {welcomesOf(language).length}</h2>
        <p>Antes de cada una dice «{greetingOf(currentDayPart(), firstNameOf(name), language, 0).hello}», con el nombre de quien entra.</p>
        {languageButtons}
        {messages(welcomesOf(language), welcome)}
      </section>
      <section className="staff-card winky-hellos">
        <h2>Mensajes para el carrito vacío: {emptyCartLines[language].length}</h2>
        <p>Después del violín, Winky le dice uno al cliente que lleva 1 minuto sin poner nada, y después cada 5. Van en este orden, sin repetirse hasta dar la vuelta.</p>
        {languageButtons}
        {messages(emptyCartLines[language], emptyCart)}
      </section>
      {playing?.seen && (
        <WinkyStage key={playing.turn} arrival={playing.arrival} talking={talking} title={arrivalNames[playing.arrival]} text={whenShown[playing.arrival] ?? "Así pasa por la tienda cada 3 minutos, y también sale con un aviso."}>
          <button className="is-main" type="button" onClick={() => watch(playing.arrival)}>Repetir</button>
          <button type="button" onClick={() => watch(allArrivals[(allArrivals.indexOf(playing.arrival) + 1) % allArrivals.length])}>Ver la próxima</button>
          <button type="button" onClick={stop}>Cerrar</button>
        </WinkyStage>
      )}
    </>
  );
}
