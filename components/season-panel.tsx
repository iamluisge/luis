"use client";

import { useState } from "react";
import { hasSeason, seasons, type Season, type Seasonal } from "@/lib/seasons";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Apaga o enciende en la página web los productos de cada temporada. */
export default function SeasonPanel({ products, hidden, showing, onShow, onChanged }: {
  products: Seasonal[];
  hidden: Season[];
  /** La temporada que se está viendo en la lista. */
  showing: Season | null;
  onShow: (season: Season | null) => void;
  onChanged: () => Promise<void>;
}) {
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const used = seasons.map((season) => ({ ...season, count: products.filter((product) => hasSeason(product, season.value)).length }))
    .filter((season) => season.count > 0 || hidden.includes(season.value));
  const allHidden = used.length > 0 && used.every((season) => hidden.includes(season.value));

  async function change(values: Season[], hide: boolean) {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_seasons_hidden", { p_seasons: values, p_hidden: hide });
    if (error) {
      console.error("No se pudo cambiar la temporada.", error);
      setErrorMessage("No se pudo cambiar. Inténtalo otra vez.");
    } else await onChanged();
    setBusy(false);
  }

  return (
    <details className="season-panel">
      <summary>Artículos de temporada</summary>
      {used.length === 0 ? <p>Todavía ningún producto tiene temporada. Elígela al registrarlo, o en «Temporada» debajo de cada producto. Si son solo algunos diseños, pulsa «Editar».</p> : (
        <>
          <p>Apaga una temporada y sus productos dejan de salir en la página web. Si solo son algunos diseños, se quitan esos y el producto sigue saliendo. En la tienda se siguen vendiendo.</p>
          <button className="staff-button" type="button" disabled={busy} onClick={() => void change(used.map((season) => season.value), !allHidden)}>{allHidden ? "Mostrar todos en la web" : "Quitar todos de la web"}</button>
          <ul>
            {used.map((season) => {
              const on = !hidden.includes(season.value);
              return (
                <li key={season.value}>
                  <div><strong>{season.name}</strong><span>{season.count} {season.count === 1 ? "producto" : "productos"}</span></div>
                  <button className="staff-button is-light" type="button" aria-pressed={showing === season.value} aria-label={`Ver los productos de ${season.name}`} onClick={() => onShow(showing === season.value ? null : season.value)}>{showing === season.value ? "Ver todos" : "Ver"}</button>
                  <button className="season-switch" type="button" role="switch" aria-checked={on} aria-label={`${season.name} en la página web`} disabled={busy} onClick={() => void change([season.value], on)}><i aria-hidden="true" />{on ? "En la web" : "Apagada"}</button>
                </li>
              );
            })}
          </ul>
          <p>¿Solo quieres quitar algunos? Toca «Ver» y pulsa «Quitar de la web» en cada uno.</p>
        </>
      )}
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
    </details>
  );
}
