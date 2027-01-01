"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import AiBalance from "@/components/ai-balance";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { creoleGreeting, greetingOrShort } from "@/lib/assistant-texts";
import { formatPhone } from "@/lib/dominican-republic";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const modes = { off: "Apagado", test: "Prueba: solo responde a un teléfono", on: "Encendido para todos los clientes" } as const;
const kinds = { reserved: "Apartó", asked: "Preguntó", seller: "Te toca a ti" } as const;
type Status = { mode: keyof typeof modes; test_phone: string | null; greeting: string; log: { id: number; created_at: string; phone: string | null; kind: keyof typeof kinds; detail: string; number: number | null }[] };

export default function AdminAssistant() {
  const { role, isOwner } = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [status, setStatus] = useState<Status | null>(null);
  const [mode, setMode] = useState<Status["mode"]>("off");
  const [phone, setPhone] = useState("");
  const [greeting, setGreeting] = useState("");
  const loaded = useRef(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const canUse = isOwner || role === "seller";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.rpc("assistant_status");
    if (error) {
      reportBackground("No se pudo cargar Winky.", error);
      if (!loaded.current) setErrorMessage(error.code === "PGRST202" ? "Falta un paso: administración debe ejecutar en Supabase el archivo 20261226250000_assistant.sql." : "No se pudo cargar Winky. Recarga la página.");
      return;
    }
    const current = data as Status;
    setStatus(current);
    // El formulario se llena una sola vez, con la primera carga que llegue: si no, borraría lo que se está escribiendo.
    if (!loaded.current) {
      loaded.current = true;
      setErrorMessage("");
      setMode(current.mode);
      setPhone(current.test_phone ?? "");
      setGreeting(greetingOrShort(current.greeting));
    }
  }, [supabase]);

  useEffect(() => {
    if (!canUse) return;
    void load();
    const timer = window.setInterval(() => void load(), 30_000);
    return () => window.clearInterval(timer);
  }, [canUse, load]);

  useLive(["messages"], load, { on: canUse, gap: 5 });

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const digits = phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");
    setNotice("");
    setErrorMessage("");
    if ((digits || mode === "test") && !/^(809|829|849)\d{7}$/.test(digits)) return setErrorMessage("Escribe el teléfono de prueba completo, por ejemplo: 809-555-1234.");
    setBusy(true);
    const { error } = await supabase.rpc("set_assistant", { p_mode: mode, p_test_phone: digits, p_greeting: greeting });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar.", error);
      return setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
    }
    setNotice("Guardado.");
    await load();
  }

  const unsaved = status !== null && !busy && (mode !== status.mode || mode === "test" && phone.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "") !== (status.test_phone ?? "") || greeting.trim() !== greetingOrShort(status.greeting).trim());
  if (!canUse) return <p>Esta pantalla es para administración y vendedoras.</p>;
  return (
    <>
      <div className="staff-heading"><h1>Winky, asistente digital de WhatsApp</h1></div>
      {isOwner && <AiBalance />}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      {!status && !errorMessage && <p>Cargando…</p>}
      {status && (
        <>
          <section className="staff-card">
            <p>Cuando un cliente manda la foto de un producto, Winky lo busca en el inventario, pregunta la cantidad si falta y se lo aparta. Si está agotado, anota al cliente en la lista de espera y le escribe cuando vuelve. Si no lo tenemos, le manda las fotos de los parecidos. La factura con el enlace solo la manda cuando el cliente pide finalizar su pedido. Si no está seguro, lo deja para una vendedora. A quien no está registrado le pregunta si es vendedor o si es para uso personal, le explica cómo comprar al por mayor, le pide sus datos y lo registra ella misma con su código. También contesta las preguntas sobre su cuenta, sus pedidos, los precios, los envíos y cómo trabaja la tienda. Contesta sola cualquier mensaje, aunque sea un punto: no hace falta llamarla por su nombre. Si una vendedora escribe en ese chat, Winky no la interrumpe: vuelve a las 2 horas, o a la media hora si el cliente saluda. Si el cliente pide una «representante», se retira hasta 12 horas; vuelve antes si el cliente escribe «Winky», o si saluda después de 2 horas sin mensajes.</p>
            <p><strong>Ahora está: {status.mode === "test" && status.test_phone ? `Prueba: solo responde al ${formatPhone(status.test_phone)}` : modes[status.mode]}</strong></p>
            {isOwner && (
              <form onSubmit={(event) => void save(event)}>
                <label className="staff-field">Estado<select value={mode} onChange={(event) => setMode(event.target.value as Status["mode"])}>{Object.entries(modes).map(([key, name]) => <option key={key} value={key}>{name}</option>)}</select></label>
                {mode === "test" && <label className="staff-field">Teléfono de prueba<input type="tel" inputMode="tel" placeholder="809-555-1234" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>}
                <label className="staff-field">Saludo fijo con el que empieza cada día de conversación<textarea required rows={5} maxLength={1000} value={greeting} onChange={(event) => setGreeting(event.target.value)} /></label>
                <p className="assistant-creole"><small>A los clientes que escriben en creol les responde todo en creol, y empieza así:<br />{creoleGreeting}</small></p>
                <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
                {unsaved && <p role="status"><strong>Todavía no está guardado: toca Guardar para que Winky lo use.</strong></p>}
                {notice && !unsaved && <p role="status">{notice}</p>}
              </form>
            )}
          </section>
          <section className="staff-card">
            <h2>Lo último que hizo</h2>
            {status.log.length === 0 ? <p>Todavía no ha atendido a nadie.</p> : (
              <ul className="staff-list">
                {status.log.map((entry) => (
                  <li key={entry.id}>
                    <span><strong>{kinds[entry.kind]}{entry.number && ` · Apartado N.º ${entry.number}`}</strong><br />{entry.detail}<br /><small>{shortDate(entry.created_at)}{entry.phone && ` · ${formatPhone(entry.phone)}`}</small></span>
                    {entry.kind === "reserved" && <Link className="staff-button is-light" href="/admin/pedidos?estado=reserved">Ver apartados</Link>}
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      )}
    </>
  );
}
