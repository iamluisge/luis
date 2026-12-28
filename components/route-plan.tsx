"use client";

import { useEffect, useState } from "react";
import { readHere } from "@/components/on-way";
import { inCountry, savedStart, type Delivery } from "@/lib/deliveries";
import { directionKey, organizeRoute } from "@/lib/organize-route";

/** En «Mis entregas»: a quién se le entrega primero, con su número 1, 2, 3… */
export default function RoutePlan({ deliveries, onChange }: { deliveries: Delivery[]; onChange: () => Promise<void> }) {
  const [farFirst, setFarFirst] = useState(true);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  useEffect(() => setFarFirst(window.localStorage.getItem(directionKey) !== "near"), []);

  const going = deliveries.filter((delivery) => !delivery.attempt);
  const numbered = going.filter((delivery) => delivery.position !== null);
  const waiting = going.length - numbered.length;
  if (going.length === 0) return null;

  async function organize() {
    setBusy(true);
    setErrorMessage("");
    try {
      const here = await readHere().catch(() => null);
      const from = here && inCountry(here) ? here : savedStart();
      if (!from) return setErrorMessage("No se pudo leer tu ubicación. Actívala en el teléfono, o elige de dónde sales en «Organizar ruta».");
      await organizeRoute(from, farFirst, going);
      await onChange();
    } catch (error) {
      console.error("No se pudo ordenar las entregas.", error);
      setErrorMessage("No se pudieron ordenar las entregas. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  function choose(far: boolean) {
    setFarFirst(far);
    window.localStorage.setItem(directionKey, far ? "far" : "near");
  }

  return (
    <section className="staff-card route-plan">
      <h2>{numbered.length > 0 ? "Entrega en este orden" : "¿Quieres que te organice las entregas?"}</h2>
      {numbered.length > 0
        ? <ol>{numbered.map((delivery, index) => (
            <li key={delivery.id} className={index === 0 ? "is-next" : undefined}>
              <button type="button" onClick={() => document.getElementById(delivery.id)?.scrollIntoView({ behavior: "smooth", block: "center" })}>
                <b>{index + 1}</b>
                <span><strong>{delivery.customer}</strong><small>Pedido N.º {delivery.number}{delivery.municipality && ` · ${delivery.municipality}`}</small></span>
                {delivery.deferred_at ? <span className="staff-pill">Al retorno</span> : index === 0 && <span className="staff-pill is-done">Sigue</span>}
              </button>
            </li>
          ))}</ol>
        : <p>Te pongo un número a cada una: el 1 es la primera que debes entregar.</p>}
      {numbered.length > 0 && waiting > 0 && <p className="voucher-warning">{waiting === 1 ? "Hay 1 entrega sin número" : `Hay ${waiting} entregas sin número`}. Pulsa «Ordenar otra vez» para incluir{waiting === 1 ? "la" : "las"}.</p>}
      <div className="cash-question" role="group" aria-label="¿Por dónde empiezas?">
        <button type="button" aria-pressed={farFirst} disabled={busy} onClick={() => choose(true)}>Primero el más lejos</button>
        <button type="button" aria-pressed={!farFirst} disabled={busy} onClick={() => choose(false)}>Primero el más cerca</button>
      </div>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <button className="staff-button ask-send" type="button" disabled={busy} onClick={() => void organize()}>{busy ? "Ordenando…" : numbered.length > 0 ? "Ordenar otra vez" : `Ordenar mis entregas (${going.length})`}</button>
    </section>
  );
}
