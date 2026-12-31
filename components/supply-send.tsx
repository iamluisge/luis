"use client";

import { useEffect, useState } from "react";
import { supplyHeaders } from "@/components/supply-status";
import { reportBackground } from "@/lib/background-error";
import { canPost, type FoundGroup } from "@/lib/group-post";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { supplyGroupName, supplyMissing, supplyProblem, type SupplyLine } from "@/lib/supply-groups";

/** Lo que se va a pedir a cada grupo, para revisarlo antes de mandarlo. */
export default function SupplySend({ order, number, onClose, onSent }: { order: string; number: number; onClose: () => void; onSent: () => Promise<void> }) {
  const [plan, setPlan] = useState<SupplyLine[] | null>(null);
  const [groups, setGroups] = useState<FoundGroup[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()!.rpc("supply_plan", { p_order: order }).then(({ data, error }) => {
      if (!active) return;
      if (error) {
        reportBackground("No se pudo saber qué falta.", error);
        return setErrorMessage(error.code === "PGRST202" ? supplyMissing : "No se pudo saber qué falta. Ciérralo y ábrelo otra vez.");
      }
      setPlan(data as SupplyLine[]);
    });
    void supplyHeaders().then((headers) => fetch("/api/supply", { headers, cache: "no-store" })).then(async (response) => {
      const answer = await response.json() as { groups?: FoundGroup[]; error?: string };
      if (!active) return;
      if (answer.groups) setGroups(answer.groups);
      else setErrorMessage(answer.error ?? "WhaTicket no respondió. Inténtalo otra vez en un momento.");
    }).catch((error: unknown) => {
      console.error("No se pudo buscar los grupos.", error);
      if (active) setErrorMessage("Se cortó la conexión. Ciérralo y ábrelo otra vez.");
    });
    return () => { active = false; };
  }, [order]);

  async function send() {
    setBusy(true);
    setErrorMessage("");
    try {
      const response = await fetch("/api/supply", { method: "POST", headers: await supplyHeaders(), body: JSON.stringify({ order }) });
      const answer = await response.json() as { error?: string };
      if (!response.ok) throw new Error(answer.error);
      await onSent();
    } catch (error) {
      console.error("No se pudo mandar la mercancía faltante.", error);
      setErrorMessage(error instanceof Error && !(error instanceof TypeError) && error.message ? error.message : "Se cortó la conexión. Ciérralo y mira si se marcó como pedida antes de mandarla otra vez.");
      setBusy(false);
    }
  }

  const storage = getSupabaseBrowserClient()!.storage.from("product-images");
  const keys = [...new Set((plan ?? []).map((line) => line.group_key))];
  const open = groups?.filter(canPost).map(({ key }) => key) ?? [];
  const units = (plan ?? []).filter((line) => open.includes(line.group_key)).reduce((total, line) => total + line.missing, 0);
  return (
    <div className="staff-dialog">
      <div className="sup-dialog" role="dialog" aria-modal="true" aria-labelledby="supply-title">
        <h2 id="supply-title">Mandar la mercancía faltante</h2>
        <p>Pedido N.º {number}. Sale un mensaje por artículo, con su foto y la cantidad que falta.</p>
        {!plan && !errorMessage && <p role="status">Buscando lo que falta…</p>}
        <div className="sup-plan">
          {keys.map((key) => {
            const group = groups?.find((one) => one.key === key);
            const problem = group ? supplyProblem(group) : "";
            const lines = plan!.filter((line) => line.group_key === key);
            return (
              <section key={key} className={problem ? "is-shut" : undefined}>
                <h3><span translate="no">{supplyGroupName(key)}</span><small>{lines[0].reason === "supplier" ? "Por su suplidor" : lines[0].reason === "route" ? <>Por la ruta <span translate="no">{lines[0].route}</span></> : "No tiene grupo de ruta: va al de Santiago"}</small></h3>
                {problem && <p role="alert">No se le puede escribir. {problem}</p>}
                <ul>
                  {lines.map((line) => (
                    <li key={line.variant_id}>
                      {/* eslint-disable-next-line @next/next/no-img-element */}
                      {line.photo ? <img src={storage.getPublicUrl(line.photo).data.publicUrl} alt="" /> : <span className="sup-nophoto">Sin foto</span>}
                      <span><strong translate="no">{line.name}</strong><small>{[line.color && `Color: ${line.color}`, line.design && `Diseño: ${line.design}`, line.size && `Talla: ${line.size}`].filter(Boolean).join(" · ")}</small></span>
                      <b>{line.missing === 1 ? "Falta 1" : `Faltan ${line.missing}`}</b>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons">
          <button className="staff-button" type="button" autoFocus disabled={busy || !groups || units === 0} onClick={() => void send()}>{busy ? "Mandando…" : !groups && !errorMessage ? "Buscando los grupos…" : `Mandar ${units} ${units === 1 ? "unidad" : "unidades"} a los grupos`}</button>
          <button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Volver</button>
        </div>
      </div>
    </div>
  );
}
