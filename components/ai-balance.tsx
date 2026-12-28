"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type State = { connected: boolean; left: number | null; checkedAt: string | null };

/** El saldo de OpenAI, para el dueño. Avisa solo cuando quedan 5 dólares. */
export default function AiBalance() {
  const [state, setState] = useState<State | null>(null);
  const [amount, setAmount] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState("");

  const ask = useCallback(async (body?: { amount: string }) => {
    const { data } = await getSupabaseBrowserClient()!.auth.getSession();
    const response = await fetch("/api/ai-balance", { method: body ? "POST" : "GET", headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" }, ...(body && { body: JSON.stringify(body) }) });
    const result = await response.json() as State & { error?: string };
    if (!response.ok) throw new Error(result.error);
    setState(result);
  }, []);
  useEffect(() => { ask().catch((error: unknown) => setMessage(error instanceof Error ? error.message : "No se pudo cargar el saldo.")); }, [ask]);

  async function save(event: FormEvent) {
    event.preventDefault();
    setBusy(true);
    setMessage("");
    try {
      await ask({ amount });
      setAmount("");
      setMessage("Guardado.");
    } catch (error) {
      setMessage(error instanceof Error && error.message ? error.message : "No se pudo guardar. Inténtalo otra vez.");
    }
    setBusy(false);
  }

  return (
    <section className="staff-card">
      <h2>Créditos de OpenAI</h2>
      {state?.connected && <p>{state.left === null ? "Anota cuánto saldo tienes para empezar a llevar la cuenta." : <><strong>Quedan unos US${state.left.toFixed(2)}</strong> · {shortDate(state.checkedAt!)}</>}</p>}
      {state && !state.connected && <p>Falta conectar la clave de administración de OpenAI para llevar la cuenta.</p>}
      <p>Te aviso en Novedades y por WhatsApp cuando queden US$5. Cada vez que recargues, escribe aquí el saldo que te muestra OpenAI. <a href="https://platform.openai.com/settings/organization/billing" target="_blank" rel="noreferrer">Ver mi saldo o recargar</a></p>
      {state?.connected && (
        <form className="printer-row" onSubmit={(event) => void save(event)}>
          <label className="staff-field">Saldo que tienes ahora, en dólares<input required type="number" inputMode="decimal" min={0} step="0.01" placeholder="20.00" value={amount} onChange={(event) => setAmount(event.target.value)} /></label>
          <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
        </form>
      )}
      {message && <p role="status">{message}</p>}
    </section>
  );
}
