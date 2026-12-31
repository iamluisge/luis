"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { catalogPath, type CatalogItem } from "@/lib/customer-catalog";
import { formatPhone } from "@/lib/dominican-republic";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Como lo peguen: con guiones, espacios, paréntesis o el +1 delante. */
const digits = (text: string) => text.replace(/\D/g, "").replace(/^1(?=\d{10}$)/, "");

export default function AdminCatalog() {
  const staff = useStaff();
  const canUse = staff.role === "admin" || staff.role === "seller";
  const [phone, setPhone] = useState("");
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [copied, setCopied] = useState(false);
  const [available, setAvailable] = useState<number | null>(null);

  useEffect(() => {
    if (!canUse) return;
    let active = true;
    fetch("/api/customer-catalog").then(async (response) => {
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      const { items } = await response.json() as { items: CatalogItem[] };
      if (active) setAvailable(items.length);
    }).catch((error: unknown) => console.warn("No se pudo contar el catálogo.", error));
    return () => { active = false; };
  }, [canUse]);
  if (!canUse) return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  async function send(event: FormEvent) {
    event.preventDefault();
    const number = digits(phone);
    setNotice("");
    setErrorMessage("");
    if (!/^[2-9]\d{9}$/.test(number)) return setErrorMessage("Escribe el número completo, con sus 10 dígitos. Por ejemplo: 849-467-4000.");
    setBusy(true);
    try {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const response = await fetch("/api/catalog-send", {
        method: "POST",
        headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
        body: JSON.stringify({ phone: number }),
      });
      const result = await response.json() as { name?: string; error?: string };
      if (!response.ok) throw new Error(result.error);
      setNotice(`Catálogo enviado ${result.name ? `a ${result.name}, ` : "al "}${formatPhone(number)}.`);
      setPhone("");
    } catch (error) {
      setErrorMessage(error instanceof Error && error.message ? error.message : "No se pudo enviar. Inténtalo otra vez.");
    }
    setBusy(false);
  }

  async function copy() {
    try {
      await navigator.clipboard.writeText(`${window.location.origin}${catalogPath}`);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 2500);
    } catch {
      setErrorMessage("No se pudo copiar el enlace. Ábrelo con «Ver el catálogo» y cópialo de arriba.");
    }
  }

  return (
    <>
      <div className="staff-heading"><h1>Enviar catálogo</h1></div>
      <form className="staff-card catalog-send" onSubmit={(event) => void send(event)}>
        <p>Al cliente le llega un enlace por WhatsApp con todo lo que hay disponible para apartar. Ahí ve las fotos, las guarda en su galería, elige lo que quiere y te lo manda por WhatsApp.</p>
        {available !== null && <p><strong>{available === 1 ? "Hay 1 artículo disponible" : `Hay ${available} artículos disponibles`}</strong> ahora mismo.</p>}
        <label className="staff-field">Número de WhatsApp del cliente
          <input required autoFocus type="tel" inputMode="tel" autoComplete="off" placeholder="849-467-4000" value={phone} onChange={(event) => setPhone(event.target.value)} />
        </label>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {notice && <p className="catalog-sent" role="status">✓ {notice}</p>}
        <div className="staff-form-buttons">
          <button className="staff-button is-whatsapp" type="submit" disabled={busy}>{busy ? "Enviando…" : "Enviar catálogo"}</button>
          <a className="staff-button is-light" href={catalogPath} target="_blank" rel="noreferrer">Ver el catálogo</a>
          <button className="staff-button is-light" type="button" onClick={() => void copy()}>{copied ? "✓ Copiado" : "Copiar enlace"}</button>
        </div>
      </form>
    </>
  );
}
