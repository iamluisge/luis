"use client";

import { useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { OrderSlip, PackageSheets, papers, PrintJob, printKinds, ProductLabel, sampleOrder, savedPaper, type Paper, type PrintKind } from "@/components/print";
import { printerSetup, type PrinterSetup } from "@/lib/direct-print";

const kinds = Object.keys(printKinds) as PrintKind[];

/** La impresora se elige una sola vez en cada computadora: solo la administración. */
export default function AdminPrinter() {
  const isAdmin = useStaff().role === "admin";
  const [chosen, setChosen] = useState<Partial<Record<PrintKind, Paper>>>({});
  const [testing, setTesting] = useState<PrintKind | null>(null);
  /** undefined: todavía se está buscando el programa. */
  const [setup, setSetup] = useState<PrinterSetup | null | undefined>();

  useEffect(() => setChosen(Object.fromEntries(kinds.map((kind) => [kind, savedPaper(kind)]))), []);
  useEffect(() => { void printerSetup().then(setSetup); }, []);
  if (!isAdmin) return <p>Solo la administración puede configurar la impresora.</p>;

  return (
    <>
      <div className="staff-heading"><h1>Configuración de impresora</h1></div>
      <section className="staff-card">
        {setup === undefined && <p>Buscando las impresoras…</p>}
        {setup === null && <p className="voucher-warning">En este equipo no está el programa «Impresora Winkel». Se puede imprimir, pero saldrá la ventana de impresión cada vez.</p>}
        {setup && <p>Elige la impresora y el papel de cada cosa. Queda guardado en este equipo y después se imprime directo, sin preguntar.</p>}
        {kinds.map((kind) => {
          const printer = setup?.chosen[kind] ?? "";
          return (
            <div className="printer-row" key={kind}>
              {setup && (
                <label className="staff-field">{printKinds[kind].label}
                  <select value={printer} onChange={(event) => void printerSetup({ [kind]: event.target.value }).then(setSetup)}>
                    <option value="" disabled>Elige la impresora</option>
                    {setup.printers.map(({ name, ready }) => <option key={name} value={name}>{name}{ready ? "" : " (apagada)"}</option>)}
                  </select>
                </label>
              )}
              <label className="staff-field">{setup ? "Papel" : printKinds[kind].label}
                <select value={chosen[kind] ?? printKinds[kind].paper} onChange={(event) => {
                  setChosen((current) => ({ ...current, [kind]: event.target.value as Paper }));
                  window.localStorage.setItem(printKinds[kind].key, event.target.value);
                }}>
                  {printKinds[kind].papers.map((paper) => <option key={paper} value={paper}>{papers[paper].label}</option>)}
                </select>
              </label>
              <button className="staff-button is-light" type="button" onClick={() => setTesting(kind)}>Imprimir prueba</button>
            </div>
          );
        })}
      </section>
      {testing && (
        <PrintJob kind={testing} onDone={() => setTesting(null)}>
          {testing === "barcode"
            ? <ProductLabel name="Etiqueta de prueba" option="Color · Diseño · Talla" code="2000000000008" />
            : testing === "slip" ? <OrderSlip order={sampleOrder} />
            : <PackageSheets order={sampleOrder} />}
        </PrintJob>
      )}
    </>
  );
}
