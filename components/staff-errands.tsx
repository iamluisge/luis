"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { clock } from "@/lib/attendance";
import { staffRoleNames, type StaffRole } from "@/lib/staff";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Errand = { id: string; note: string; started_at: string; ended_at: string | null; by: string | null };
type Person = { id: string; name: string; role: StaffRole; errands: Errand[] };
const tasks = ["Recolectando mercancía", "Organizando mercancía", "Recibiendo mercancía"];

/** Solo para administradores: quién está haciendo algo lejos de la computadora. Se le cierra la sesión y Winky no le pregunta; al volver a entrar con su contraseña, sigue sola. */
export default function StaffErrands() {
  const [people, setPeople] = useState<Person[] | null>(null);
  const [choosing, setChoosing] = useState("");
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("admin_errands");
    if (error) {
      reportBackground("No se pudo cargar quién está fuera de la computadora.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261229150000_staff_errands.sql." : "No se pudo cargar. Recarga la página.");
    }
    setPeople(data as Person[]);
  }, []);
  useEffect(() => {
    void load();
    // Quien vuelve a entrar sale de la pausa solo: aquí se ve sin recargar.
    const timer = window.setInterval(() => { if (!document.hidden) void load(); }, 60_000);
    return () => window.clearInterval(timer);
  }, [load]);

  useLive(["staff"], load);

  async function save(name: "admin_start_errand" | "admin_end_errand", values: Record<string, string>) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc(name, values);
    if (error) {
      console.error("No se pudo cambiar la vigilancia de Winky.", error);
      setErrorMessage("No se pudo guardar. Inténtalo otra vez.");
    } else {
      setChoosing("");
      setNote("");
      await load();
    }
    setBusy(false);
  }

  function start(event: FormEvent) {
    event.preventDefault();
    if (note.trim().length < 3) return setErrorMessage("Escribe qué va a hacer.");
    void save("admin_start_errand", { p_account: choosing, p_note: note });
  }

  return (
    <section className="staff-card" id="fuera">
      <h2>Fuera de la computadora</h2>
      <p>Si alguien va a hacer algo lejos de la computadora, ponlo aquí: se le cierra la sesión, Winky no le pregunta ni se le descuenta. Cuando vuelva a entrar con su contraseña, Winky se activa sola.</p>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <ul className="staff-list errand-list">
        {people?.map((person) => {
          const open = person.errands.find((errand) => !errand.ended_at);
          const done = person.errands.filter((errand) => errand.ended_at);
          return (
            <li key={person.id} className={open ? "is-out" : undefined}>
              <span>
                <strong>{person.name}</strong>
                {open ? <small><b>{open.note}</b> · desde las {clock(open.started_at)}{open.by && ` · lo puso ${open.by}`}</small> : <small>{staffRoleNames[person.role]} · Winky activa</small>}
                {done.map((errand) => <small key={errand.id}>{errand.note}: {clock(errand.started_at)} a {clock(errand.ended_at!)}</small>)}
              </span>
              {choosing !== person.id && <span className="staff-row-buttons">{open
                ? <button className="is-main" type="button" disabled={busy} onClick={() => void save("admin_end_errand", { p_account: person.id })}>Activar a Winky</button>
                : <button type="button" disabled={busy} onClick={() => { setChoosing(person.id); setNote(""); setErrorMessage(""); }}>Pausar a Winky</button>}</span>}
              {choosing === person.id && (
                <form className="errand-form" onSubmit={start}>
                  <div>{tasks.map((task) => <button type="button" key={task} aria-pressed={note === task} onClick={() => setNote(task)}>{task}</button>)}</div>
                  <label className="staff-field">¿Qué va a hacer?<input required minLength={3} maxLength={120} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Elige arriba o escribe otra cosa" /></label>
                  <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Pausar y cerrar su sesión"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={() => setChoosing("")}>Volver</button></div>
                </form>
              )}
            </li>
          );
        })}
        {people?.length === 0 && <li>No hay empleados de la tienda.</li>}
      </ul>
      <small>Su sesión se cierra en unos segundos. Si la pausa fue un error, pulsa «Activar a Winky».</small>
    </section>
  );
}
