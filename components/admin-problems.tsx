"use client";

import { useCallback, useEffect, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Problem = { id: string; number: number; body: string; contact: string | null; customer_name: string | null; page: string | null; device: string | null; created_at: string; resolved_at: string | null; resolved_by_name: string | null };
type Attachment = { url: string; video: boolean };

function Attachments({ id }: { id: string }) {
  const [files, setFiles] = useState<Attachment[] | null>(null);
  const [failed, setFailed] = useState(false);

  async function open() {
    const bucket = getSupabaseBrowserClient()!.storage.from("problem-reports");
    const { data, error } = await bucket.list(id);
    const links = data?.length ? await bucket.createSignedUrls(data.map((file) => `${id}/${file.name}`), 3600) : { data: [], error: null };
    if (error || links.error) {
      console.error("No se pudieron abrir los archivos del reporte.", error ?? links.error);
      return setFailed(true);
    }
    setFiles((links.data ?? []).flatMap((link, index) => link.signedUrl ? [{ url: link.signedUrl, video: String(data?.[index].metadata?.mimetype ?? "").startsWith("video/") }] : []));
  }

  if (failed) return <p className="staff-error" role="alert">No se pudieron abrir. Recarga la página.</p>;
  if (!files) return <button className="staff-button is-light" type="button" onClick={() => void open()}>Ver fotos y videos</button>;
  if (files.length === 0) return <small>No envió fotos ni videos.</small>;
  return (
    <div className="problem-files">
      {files.map((file) => file.video
        ? <video key={file.url} src={file.url} controls preload="metadata" />
        // Archivo privado con enlace temporal: no pasa por el optimizador de imágenes.
        // eslint-disable-next-line @next/next/no-img-element
        : <a key={file.url} href={file.url} target="_blank" rel="noreferrer"><img src={file.url} alt="Foto del problema" /></a>)}
    </div>
  );
}

export default function AdminProblems() {
  const staff = useStaff();
  const isAdmin = staff.isOwner;
  const [problems, setProblems] = useState<Problem[] | null>(null);
  const [showResolved, setShowResolved] = useState(false);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const query = getSupabaseBrowserClient()!.from("problem_reports").select("id, number, body, contact, customer_name, page, device, created_at, resolved_at, resolved_by_name");
    const { data, error } = await (showResolved ? query.not("resolved_at", "is", null) : query.is("resolved_at", null)).order("number", { ascending: false }).limit(200).returns<Problem[]>();
    if (error) {
      reportBackground("No se pudieron cargar los reportes.", error);
      setErrorMessage("No se pudieron cargar los reportes. Recarga la página.");
    } else setProblems(data);
  }, [showResolved]);
  useEffect(() => { if (isAdmin) void load(); }, [isAdmin, load]);
  useLive(["messages"], load, { on: isAdmin });
  if (!isAdmin) return <p>Solo el administrador principal ve los problemas reportados.</p>;

  async function resolve(problem: Problem) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("admin_resolve_problem", { p_report: problem.id, p_resolved: !problem.resolved_at });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el reporte.", error);
      return setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
    }
    window.dispatchEvent(new Event("winkel-news"));
    await load();
  }

  const show = (resolved: boolean) => { if (resolved !== showResolved) { setProblems(null); setShowResolved(resolved); } };
  return (
    <>
      <div className="staff-heading"><h1>Problemas reportados</h1></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <div className="order-tabs" role="group" aria-label="Estado"><button type="button" aria-pressed={!showResolved} onClick={() => show(false)}>Por resolver</button><button type="button" aria-pressed={showResolved} onClick={() => show(true)}>Resueltos</button></div>
      {!problems && !errorMessage && <p>Cargando…</p>}
      {problems?.length === 0 && <p className="staff-card">{showResolved ? "Todavía no hay problemas resueltos." : "No hay problemas por resolver."}</p>}
      {problems?.map((problem) => (
        <section className="staff-card problem-card" key={problem.id}>
          <header><h2>N.º {problem.number} · {problem.customer_name ?? "Sin cuenta"}</h2><span>{shortDate(problem.created_at)}</span></header>
          <p className="problem-body">{problem.body}</p>
          {problem.contact && <p><strong>Contacto:</strong> {problem.contact}</p>}
          <Attachments id={problem.id} />
          <details><summary>Datos técnicos</summary><small>{problem.page}<br />{problem.device}</small></details>
          <div className="staff-form-buttons"><button className={`staff-button${problem.resolved_at ? " is-light" : ""}`} type="button" disabled={busy} onClick={() => void resolve(problem)}>{problem.resolved_at ? "Volver a abrir" : "Marcar como resuelto"}</button>{problem.resolved_at && <small>Resuelto el {shortDate(problem.resolved_at)} por {problem.resolved_by_name}</small>}</div>
        </section>
      ))}
    </>
  );
}
