"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef, useState, type CSSProperties } from "react";
import WinkyFigure from "@/components/winky-figure";
import { bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import { noteText, senderName, type StaffNote } from "@/lib/winky-voice";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export type StaffPending = { messages: { id: string; sender: string | null }[]; topics: { kind: string; keys: string[] }[] };

/** Entre un aviso de novedades y otro. Los mensajes del equipo salen al momento. */
const topicsEveryMs = 5 * 60_000;
/** Los clientes que esperan cambian todo el tiempo: no se repite tan seguido. */
const waitingEveryMs = 30 * 60_000;
const writtenMs = 9000;
/** Lo que se espera a que vaya a verlas. Después Winky sale en el centro, y otra vez cada tanto si sigue sin ir. */
const lateMs = 15 * 60_000;
/** Lo que tarda en llegar corriendo hasta el centro. */
const runMs = 2200;
const newsPage = "/admin/novedades";

type Told = { keys: string[]; topicsAt: number; waitingAt: number };
/** Desde cuándo está cada novedad sin que entre a verlas; cero es que ya fue. */
type Unseen = { since: Record<string, number>; insistedAt: number; times: number };
const unseenKey = (staffId: string) => `winkel-winky-sin-ver-${staffId}`;
const nothingUnseen: Unseen = { since: {}, insistedAt: 0, times: 0 };

function readSaved<Value extends object>(key: string, empty: Value): Value {
  try { return { ...empty, ...JSON.parse(window.localStorage.getItem(key) ?? "{}") as Partial<Value> }; } catch { return empty; }
}

/** Cada vez que sale le toca otra frase, aunque se recargue la página. */
function nextTurn() {
  const key = "winkel-winky-turno";
  const turn = (Number(window.localStorage.getItem(key)) || Math.floor(Math.random() * 1000)) + 1;
  window.localStorage.setItem(key, String(turn));
  return turn;
}

/** Winky le avisa a cada empleado de lo nuevo, con ladrido, voz y un cartelito que se va solo. */
export default function StaffWinky({ staffId, pending }: { staffId: string; pending: StaffPending | null }) {
  const [note, setNote] = useState<StaffNote | null>(null);
  const { talking, say, hush } = useWinkyVoice();
  const [heard, setHeard] = useState(false);
  const closeRef = useRef<number | undefined>(undefined);
  const onNews = usePathname() === newsPage;

  useEffect(() => {
    if (!pending) return;
    // Lo ya dicho se guarda en el dispositivo: no se repite al cambiar de pantalla ni en otra pestaña.
    const key = `winkel-winky-dijo-${staffId}`;
    const told = readSaved<Told>(key, { keys: [], topicsAt: 0, waitingAt: 0 });
    const known = new Set(told.keys);
    const now = Date.now();
    const messages = pending.messages.filter(({ id }) => !known.has(id));
    const fresh = pending.topics.filter(({ kind, keys }) => keys.some((item) => !known.has(`${kind}:${item}`))
      && now - told.topicsAt > topicsEveryMs && (kind !== "waiting" || now - told.waitingAt > waitingEveryMs));
    if (messages.length === 0 && fresh.length === 0) return;
    // Con un mensaje nuevo se dice el mensaje; las novedades quedan para la próxima vuelta.
    const byMessage = messages.length > 0;
    const said = byMessage ? messages.map(({ id }) => id) : fresh.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`));
    const alive = new Set([...pending.messages.map(({ id }) => id), ...pending.topics.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`))]);
    window.localStorage.setItem(key, JSON.stringify({
      keys: [...told.keys.filter((item) => alive.has(item)), ...said],
      topicsAt: byMessage ? told.topicsAt : now,
      waitingAt: !byMessage && fresh.some(({ kind }) => kind === "waiting") ? now : told.waitingAt,
    } satisfies Told));
    const turn = nextTurn();
    // El del centro no se cambia por el cartelito.
    setNote((current) => current?.late ? current : { senders: byMessage ? [...new Set(messages.map(({ sender }) => senderName(sender)))] : [], topics: byMessage ? [] : fresh.map(({ kind }) => kind), turn });
  }, [pending, staffId]);

  // Pasaron 15 minutos y no ha ido a Novedades: Winky se le para en el centro de la pantalla.
  useEffect(() => {
    if (!pending) return;
    const key = unseenKey(staffId);
    const saved = readSaved(key, nothingUnseen);
    const now = Date.now();
    const all = [...pending.messages.map(({ id }) => id), ...pending.topics.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`))];
    const since = Object.fromEntries(all.map((item) => [item, onNews ? 0 : saved.since[item] ?? now]));
    const isLate = (item: string) => since[item] > 0 && now - since[item] >= lateMs;
    const insist = !onNews && now - saved.insistedAt >= lateMs && all.some(isLate);
    window.localStorage.setItem(key, JSON.stringify({ since, insistedAt: insist ? now : saved.insistedAt, times: onNews || !all.some(isLate) ? 0 : saved.times + (insist ? 1 : 0) } satisfies Unseen));
    if (onNews) setNote((current) => current?.late ? null : current);
    if (!insist) return;
    const messages = pending.messages.filter(({ id }) => isLate(id));
    setNote({ late: true, again: saved.times > 0, senders: [...new Set(messages.map(({ sender }) => senderName(sender)))], topics: pending.topics.filter(({ kind, keys }) => keys.some((item) => isLate(`${kind}:${item}`))).map(({ kind }) => kind), turn: nextTurn() });
  }, [onNews, pending, staffId]);

  useEffect(() => {
    setHeard(false);
    if (!note) return;
    let active = true;
    const close = (after: number) => {
      window.clearTimeout(closeRef.current);
      // El del centro se queda hasta que lo atienda.
      if (!note.late) closeRef.current = window.setTimeout(() => setNote(null), after);
    };
    close(30_000);
    const speak = async () => {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const arrived = new Promise((next) => window.setTimeout(next, note.late ? runMs : 0));
      const voice = fetchVoice(note, data.session?.access_token);
      voice.catch(() => {});
      // La bienvenida va primero.
      for (let turn = 0; turn < 40 && document.querySelector(".greeting"); turn += 1) await new Promise((next) => window.setTimeout(next, 500));
      // Primero llega, y entonces ladra.
      await arrived;
      if (active) await say([bark, { source: voice }]);
    };
    const unlock = () => { forget(); void attempt(); };
    const forget = () => { for (const event of ["pointerup", "keydown"]) window.removeEventListener(event, unlock); };
    async function attempt() {
      try {
        await speak();
        if (!active) return;
        setHeard(true);
        close(1500);
      } catch (error) {
        if (!active) return;
        close(writtenMs);
        // El navegador no deja sonar nada hasta que toquen la página: ladra en el primer toque.
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          close(30_000);
          for (const event of ["pointerup", "keydown"]) window.addEventListener(event, unlock);
        } else {
          setHeard(true);
          console.warn("No se pudo oír a Winky.", error);
        }
      }
    }
    void attempt();
    return () => { active = false; forget(); window.clearTimeout(closeRef.current); hush(); };
  }, [hush, note, say]);

  /** Los 15 minutos cuentan desde que dice que más tarde. */
  function later() {
    const key = unseenKey(staffId);
    window.localStorage.setItem(key, JSON.stringify({ ...readSaved(key, nothingUnseen), insistedAt: Date.now() }));
    setNote(null);
  }

  if (!note) return null;
  if (note.late) return (
    <div className="staff-winky-late" style={{ "--run": `${runMs}ms` } as CSSProperties}>
      <i className="winky-runner" aria-hidden="true" />
      <section role="alertdialog" aria-modal="true" aria-labelledby="winky-late" aria-describedby="winky-late-text">
        <WinkyFigure talking={talking} />
        <div>
          <h2 id="winky-late">{note.again ? "¡Volví, volví!" : "Tiene novedades sin ver"}</h2>
          <p id="winky-late-text">{noteText(note)}</p>
          <span><Link href={newsPage} onClick={() => setNote(null)}>Ver ahora</Link><button type="button" onClick={later}>Más tarde</button></span>
        </div>
      </section>
    </div>
  );
  return (
    <aside className="staff-winky" role="status">
      <WinkyFigure talking={talking} />
      <div>
        <strong>Winky</strong>
        <p>{noteText(note)}</p>
        <span><Link href="/admin/novedades" onClick={() => setNote(null)}>Ver novedades</Link></span>
      </div>
      {/* Cerrarlo la callaría: la X sale cuando termina de hablar. */}
      {heard && <button type="button" aria-label="Cerrar el aviso" onClick={() => setNote(null)}>×</button>}
    </aside>
  );
}
