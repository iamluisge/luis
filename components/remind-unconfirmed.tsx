"use client";

import { useState } from "react";
import { askConfirm } from "@/components/confirm-dialog";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Manda el recordatorio a los elegidos de «Registro sin terminar»: los de WhatsApp, uno cada 5 segundos; los correos, enseguida. */
export default function RemindUnconfirmed({ chosen, emails, able, waiting, onAll }: { chosen: string[]; /** A cuántos de los elegidos les llega por correo. */ emails: number; /** A cuántos se les puede escribir ahora. */ able: number; waiting: number; onAll: (on: boolean) => void }) {
  const [busy, setBusy] = useState(false);
  const [note, setNote] = useState("");
  const [problem, setProblem] = useState("");

  async function run(work: () => Promise<string>) {
    setBusy(true);
    setNote("");
    setProblem("");
    try { setNote(await work()); } catch (cause) { setProblem((cause as Error).message); }
    setBusy(false);
  }
  async function send() {
    const many = chosen.length !== 1;
    const sure = await askConfirm({
      kind: "send", title: many ? `¿Enviar mensaje a ${chosen.length} clientes?` : "¿Enviar mensaje a 1 cliente?", confirm: "Enviar",
      text: "Les recuerda lo que les falta confirmar y les manda el enlace para terminar.",
      notes: [
        ...(chosen.length > emails ? [`Por WhatsApp: ${chosen.length - emails}. Salen uno cada 5 segundos.`] : []),
        ...(emails > 0 ? [`Por correo: ${emails}. Ya confirmaron el correo y les falta el WhatsApp.`] : []),
      ],
    });
    if (!sure) return;
    await run(async () => {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/unconfirmed-accounts", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token ?? ""}` }, body: JSON.stringify({ accounts: chosen }) }).catch(() => null);
      const answer = await response?.json().catch(() => null) as { queued?: number; error?: string } | null;
      if (!response?.ok) throw new Error(answer?.error ?? "No se pudieron enviar los mensajes. Inténtalo otra vez.");
      return "Listo: los mensajes están saliendo. Puedes cerrar esta ventana.";
    });
  }
  const stop = () => run(async () => {
    const { error } = await getSupabaseBrowserClient()!.rpc("stop_whatsapp_queue", { p_kind: "unconfirmed" });
    if (error) {
      console.error("No se pudo detener el envío.", error);
      throw new Error("No se pudo detener. Inténtalo otra vez.");
    }
    return "Se detuvo el envío. Los que ya salieron no se pueden devolver.";
  });

  return (
    <div className="live-send">
      {able > 0 && <label><input type="checkbox" checked={chosen.length === able} onChange={(event) => onAll(event.target.checked)} /><span>Elegir todos</span></label>}
      {able > 0 && <button type="button" disabled={busy || chosen.length === 0} onClick={() => void send()}>{busy ? "Enviando…" : `Enviar mensaje (${chosen.length})`}</button>}
      {waiting > 0 && <p><span>{`Por salir: ${waiting}`}</span><button type="button" disabled={busy} onClick={() => void stop()}>Detener</button></p>}
      {note && <p role="status">{note}</p>}
      {problem && <p className="att-note is-problem" role="alert">{problem}</p>}
    </div>
  );
}
