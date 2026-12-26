"use client";

import { useEffect, useState } from "react";
import { papers, PrintJob, printKinds, savedPaper, type Paper, type PrintKind } from "@/components/print";

const kinds = Object.keys(printKinds) as PrintKind[];

export default function AdminPrinter() {
  const [chosen, setChosen] = useState<Partial<Record<PrintKind, Paper>>>({});
  const [testing, setTesting] = useState<PrintKind | null>(null);

  useEffect(() => setChosen(Object.fromEntries(kinds.map((kind) => [kind, savedPaper(kind)]))), []);

  return (
    <>
      <h1>Configuración de impresora</h1>
      <section className="staff-card">
        <p>Elige el papel de cada impresión. Se guarda en este equipo; la impresora se elige en la ventana de impresión del navegador.</p>
        {kinds.map((kind) => (
          <div className="printer-row" key={kind}>
            <label className="staff-field">{printKinds[kind].label}
              <select value={chosen[kind] ?? printKinds[kind].paper} onChange={(event) => {
                setChosen((current) => ({ ...current, [kind]: event.target.value as Paper }));
                window.localStorage.setItem(printKinds[kind].key, event.target.value);
              }}>
                {printKinds[kind].papers.map((paper) => <option key={paper} value={paper}>{papers[paper].label}</option>)}
              </select>
            </label>
            <button className="staff-button is-light" type="button" disabled={testing !== null} onClick={() => setTesting(kind)}>Imprimir prueba</button>
          </div>
        ))}
      </section>
      {testing && (
        <PrintJob kind={testing} onDone={() => setTesting(null)}>
          <article className="print-page"><strong>WINKEL</strong><p>Prueba: {printKinds[testing].label}</p></article>
        </PrintJob>
      )}
    </>
  );
}
