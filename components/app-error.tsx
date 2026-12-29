"use client";

import { useEffect, useState } from "react";

const key = "winkel-recarga";
const texts = {
  es: { title: "La página se detuvo un momento", lead: "Toca el botón para volver a cargarla. No perdiste tu cuenta ni tu carrito.", button: "Cargar otra vez" },
  ht: { title: "Paj la kanpe yon ti moman", lead: "Peze bouton an pou chaje l ankò. Ou pa pèdi kont ou ni panye ou.", button: "Chaje ankò" },
  en: { title: "The page stopped for a moment", lead: "Tap the button to load it again. You did not lose your account or your cart.", button: "Load again" },
};

/** Cuando algo falla al dibujar la página: se recarga sola una vez, que casi siempre basta, y si vuelve a fallar sale un aviso claro. */
export default function AppError({ error }: { error: Error }) {
  const [shown, setShown] = useState(false);
  const [text, setText] = useState(texts.es);
  useEffect(() => {
    console.error("La página falló.", error);
    let last = Date.now();
    try {
      const region = window.localStorage.getItem("winkel-region");
      const phone = navigator.language.slice(0, 2);
      setText(region === "ht" || (!region && (phone === "ht" || phone === "fr")) ? texts.ht : region === "us" ? texts.en : texts.es);
      last = Number(window.sessionStorage.getItem(key)) || 0;
      window.sessionStorage.setItem(key, String(Date.now()));
    } catch { /* Sin memoria no se sabe si ya se recargó: se muestra el aviso. */ }
    if (Date.now() - last > 60_000) window.location.reload();
    else setShown(true);
  }, [error]);
  if (!shown) return null;
  return (
    <main style={{ minHeight: "100vh", padding: 24, display: "grid", placeContent: "center", justifyItems: "center", gap: 14, textAlign: "center", fontFamily: "system-ui, sans-serif", background: "#0b0b0c", color: "#fff" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src="/winkel-logo-blanco.svg" alt="Winkel" width={200} />
      <h1 style={{ margin: "14px 0 0", fontSize: 26 }}>{text.title}</h1>
      <p style={{ maxWidth: 380, margin: 0, color: "#ffffffc7", fontSize: 16, lineHeight: 1.5 }}>{text.lead}</p>
      <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 52, marginTop: 10, padding: "0 28px", border: 0, borderRadius: 999, background: "linear-gradient(120deg, #e11d48, #6d0719)", color: "#fff", font: "inherit", fontSize: 17, fontWeight: 700, cursor: "pointer" }}>{text.button}</button>
    </main>
  );
}
