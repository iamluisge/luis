"use client";

import { useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { arrive, bark, useWinkyVoice } from "@/components/use-winky-voice";
import WinkyFigure from "@/components/winky-figure";
import WinkyRunner from "@/components/winky-runner";
import WinkyStage from "@/components/winky-stage";
import { currentDayPart, firstNameOf, greetingOf, welcomesOf } from "@/lib/greeting";
import type { Language } from "@/lib/i18n";
import { allArrivals, arrivalNames, type Arrival } from "@/lib/winky-arrivals";

const languages: [Language, string][] = [["es", "Español"], ["en", "Inglés"], ["ht", "Criollo"]];

const whenShown: Partial<Record<Arrival, string>> = {
  policia: "Así sale cuando alguien lleva 5 minutos sin actividad.",
  violin: "Así sale cuando un cliente lleva 5 minutos con el carrito vacío.",
  anonuevo: "Así les sale a cada cliente y a cada persona del equipo, una sola vez, del 1 al 10 de enero.",
  megafono: "Así le sale a cada cliente, una sola vez, cuando hay ofertas nuevas.",
  fiesta: "Así sale cuando un cliente pone lo primero en el carrito.",
};

/** El dueño ve todas las llegadas de Winky y oye todas sus bienvenidas, sin esperar a que salgan solas. */
export default function AdminWinkyGallery() {
  const { isOwner, name } = useStaff();
  const { say, hush, audible, talking } = useWinkyVoice();
  const [playing, setPlaying] = useState<{ arrival: Arrival; turn: number; seen: boolean } | null>(null);
  const [language, setLanguage] = useState<Language>("es");
  const [heard, setHeard] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const turnRef = useRef(0);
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

  async function listen(index: number) {
    stop();
    setErrorMessage("");
    const turn = turnRef.current;
    setHeard(index);
    try {
      const voice = fetch("/api/greeting", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ piece: "welcome", part: currentDayPart(), language, turn: index }) })
        .then((response) => { if (!response.ok) throw new Error(`HTTP ${response.status}`); return response.blob(); });
      voice.catch(() => {});
      await audible();
      if (turn === turnRef.current) await say([bark, { source: voice }]);
    } catch (error) {
      console.error("No se pudo oír la bienvenida.", error);
      if (turn === turnRef.current) setErrorMessage("No se pudo oír esa bienvenida. Inténtalo otra vez.");
    }
    if (turn === turnRef.current) setHeard(null);
  }

  return (
    <>
      <div className="staff-heading"><h1>Animaciones y bienvenidas de Winky</h1></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card winky-gallery">
        <h2>Animaciones: {allArrivals.length}</h2>
        <p>Pulsa una para verla en grande y con su sonido.</p>
        <ul>
          {allArrivals.map((arrival) => <li key={arrival}><button type="button" disabled={playing !== null && !playing.seen} onClick={() => watch(arrival)}><span aria-hidden="true"><WinkyRunner arrival={arrival} /></span><strong>{arrivalNames[arrival]}</strong></button></li>)}
        </ul>
      </section>
      <section className="staff-card winky-hellos">
        <h2>Bienvenidas: {welcomesOf(language).length}</h2>
        <p>Antes de cada una dice «{greetingOf(currentDayPart(), firstNameOf(name), language, 0).hello}», con el nombre de quien entra.</p>
        <div className="staff-form-buttons">{languages.map(([code, label]) => <button className={`staff-button${code === language ? "" : " is-light"}`} type="button" aria-pressed={code === language} key={code} onClick={() => { stop(); setLanguage(code); }}>{label}</button>)}</div>
        <ol>
          {welcomesOf(language).map((text, index) => (
            <li key={text} className={heard === index ? "is-on" : undefined}>
              <span lang={language}>{text}</span>
              {heard === index ? <><WinkyFigure talking={talking} /><button className="staff-button" type="button" onClick={stop}>Parar</button></> : <button className="staff-button is-light" type="button" onClick={() => void listen(index)}>Escuchar</button>}
            </li>
          ))}
        </ol>
      </section>
      {playing?.seen && (
        <WinkyStage key={playing.turn} arrival={playing.arrival} talking={talking} title={arrivalNames[playing.arrival]} text={whenShown[playing.arrival] ?? "Así sale cuando hay un aviso o un cliente hace un pedido."}>
          <button className="is-main" type="button" onClick={() => watch(playing.arrival)}>Repetir</button>
          <button type="button" onClick={() => watch(allArrivals[(allArrivals.indexOf(playing.arrival) + 1) % allArrivals.length])}>Ver la próxima</button>
          <button type="button" onClick={stop}>Cerrar</button>
        </WinkyStage>
      )}
    </>
  );
}
