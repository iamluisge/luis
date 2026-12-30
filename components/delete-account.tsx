"use client";

import Image from "next/image";
import Link from "next/link";
import { useState, type FormEvent } from "react";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Pide que eliminen la cuenta. Google Play exige que se pueda hacer desde aquí, sin entrar a la aplicación. Llega a administración como un reporte. */
export default function DeleteAccount() {
  const [name, setName] = useState("");
  const [contact, setContact] = useState("");
  const [sure, setSure] = useState(false);
  const [busy, setBusy] = useState(false);
  const [sent, setSent] = useState<number | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  async function send(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("report_problem", {
      p_body: `ELIMINAR CUENTA: ${name.trim()} pide que se elimine su cuenta y sus datos. Confirma primero que es la persona, por su teléfono o correo.`, p_contact: contact, p_page: window.location.href, p_device: navigator.userAgent,
    });
    setBusy(false);
    if (error) {
      console.error("No se pudo enviar la solicitud.", error);
      return setErrorMessage(error.message.includes("TOO_MANY_REPORTS") ? "Ya enviaste varias solicitudes hoy. Escríbenos por WhatsApp." : "No se pudo enviar. Inténtalo otra vez.");
    }
    void fetch("/api/problem-reports", { method: "POST", keepalive: true }).catch((cause) => console.error("No se pudo avisar de la solicitud.", cause));
    setSent((data as { number: number }).number);
  }

  return (
    <main className="legal-page">
      <Link href="/"><Image src="/winkel-logo.svg" alt="Winkel" width={180} height={70} priority /></Link>
      <h1>Eliminar mi cuenta de Winkel</h1>
      {sent !== null ? <p className="legal-done" role="status"><strong>✓ Recibimos tu solicitud número {sent}.</strong> Te escribiremos para confirmar que eres tú, y eliminaremos tu cuenta en un plazo de 30 días.</p> : (
        <>
          <p>Pídelo aquí, aunque ya no tengas la aplicación. Te escribiremos para confirmar que eres tú, y lo haremos en un plazo de 30 días.</p>
          <h2>Qué se borra</h2>
          <p>Tu cuenta, usuario, contraseña, teléfono, correo, direcciones, ubicaciones, favoritos, opiniones, saldo de Winky puntos y las fotos que enviaste.</p>
          <h2>Qué se conserva</h2>
          <p>Las facturas y los pagos, solo durante el tiempo que exige la ley. Si tienes un pedido en camino o un saldo pendiente, primero lo cerramos contigo.</p>
          <form onSubmit={send}>
            <label className="staff-field">Tu nombre<input required minLength={2} maxLength={120} autoComplete="name" value={name} onChange={(event) => setName(event.target.value)} /></label>
            <label className="staff-field">El teléfono o el correo de tu cuenta<input required minLength={6} maxLength={120} value={contact} onChange={(event) => setContact(event.target.value)} /></label>
            <label className="legal-check"><input required type="checkbox" checked={sure} onChange={(event) => setSure(event.target.checked)} /> Entiendo que mi cuenta no se podrá recuperar.</label>
            {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Enviando…" : "Pedir que eliminen mi cuenta"}</button>
          </form>
        </>
      )}
      <p><Link href="/privacidad">Política de privacidad</Link> · <Link href="/">Volver a la tienda</Link></p>
    </main>
  );
}
