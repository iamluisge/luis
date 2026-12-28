"use client";

import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState } from "react";
import NewsIcon from "@/components/news-icon";
import WinkyStage from "@/components/winky-stage";
import { arrive, bark, fetchVoice, useWinkyVoice } from "@/components/use-winky-voice";
import { lookOf, mixedLook } from "@/lib/news-looks";
import { chosenLanguage, useLanguage } from "@/lib/language";
import { noteText, senderName, type StaffNote } from "@/lib/winky-voice";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { nextArrival, type Arrival } from "@/lib/winky-arrivals";
import { playNotice } from "@/lib/notice-sound";
import { lockVoice } from "@/lib/winky-audio";

export type StaffPending = { messages: { id: string; sender: string | null }[]; /** Artículos que volvieron y un cliente de este empleado quería. */ back: { id: string; product: string; customer: string }[]; topics: { kind: string; keys: string[] }[] };

/** Entre un aviso de novedades y otro. Los mensajes del equipo salen al momento. */
const topicsEveryMs = 5 * 60_000;
/** Los clientes que esperan cambian todo el tiempo: no se repite tan seguido. */
const waitingEveryMs = 30 * 60_000;
/** Lo que se espera a que vaya a verlas. Después Winky sale en el centro, y otra vez cada tanto si sigue sin ir. */
const lateMs = 15 * 60_000;
const newsPage = "/admin/novedades";
/** De un pedido confirmado Winky nunca sale ni habla: entran muchos seguidos y no dejaría trabajar. Solo suena, y vuelve a sonar cada 15 minutos si no los ven. */
const quietKind = "confirmed";
const ordersPage = "/admin/pedidos";

/** Un solo tipo de aviso lleva su color y su símbolo; varios juntos, el de todos. */
const kindsOf = (note: StaffNote) => note.senders.length > 0 ? ["message"] : note.back?.length ? ["back"] : note.topics;

type Told = { keys: string[]; topicsAt: number; waitingAt: number };
/** Desde cuándo está cada novedad sin que entre a verlas; cero es que ya fue. */
type Unseen = { since: Record<string, number>; insistedAt: number; times: number; /** La última vez que volvió a sonar por los confirmados. */ rungAt?: number };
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

/** Winky le avisa a cada empleado de lo nuevo: siempre llega primero, cada vez de una manera, y después da el mensaje. */
export default function StaffWinky({ staffId, pending }: { staffId: string; pending: StaffPending | null }) {
  const [note, setNote] = useState<StaffNote & { arrival: Arrival } | null>(null);
  const language = useLanguage();
  const { talking, say, hush, audible } = useWinkyVoice();
  const [heard, setHeard] = useState(false);
  /** Ya pasó la bienvenida: le toca salir. */
  const [ready, setReady] = useState(false);
  const pathname = usePathname();
  const onNews = pathname === newsPage;
  /** Quien abre los pedidos ya vio los confirmados. */
  const onOrders = pathname.startsWith(ordersPage);
  /** Solo avisa la pestaña que se está mirando: en otra se oiría sin verse, y aquí ya no saldría. */
  const [visible, setVisible] = useState(false);
  useEffect(() => {
    const look = () => setVisible(document.visibilityState === "visible");
    look();
    document.addEventListener("visibilitychange", look);
    return () => document.removeEventListener("visibilitychange", look);
  }, []);

  useEffect(() => {
    // Con un aviso puesto, lo nuevo espera su turno: no se le corta la palabra ni se pierde.
    if (!pending || !visible || note) return;
    // Lo ya dicho se guarda en el dispositivo: no se repite al cambiar de pantalla ni en otra pestaña.
    const key = `winkel-winky-dijo-${staffId}`;
    const told = readSaved<Told>(key, { keys: [], topicsAt: 0, waitingAt: 0 });
    const known = new Set(told.keys);
    const now = Date.now();
    const messages = pending.messages.filter(({ id }) => !known.has(id));
    const back = messages.length > 0 ? [] : pending.back.filter(({ id }) => !known.has(id));
    const news = pending.topics.filter(({ kind, keys }) => kind !== quietKind && keys.some((item) => !known.has(`${kind}:${item}`))
      && (kind === "problems" || now - told.topicsAt > topicsEveryMs) && (kind !== "waiting" || now - told.waitingAt > waitingEveryMs));
    // Un reporte de la página se dice solo, para que no se pierda entre las demás.
    const urgent = news.filter(({ kind }) => kind === "problems");
    const fresh = messages.length + back.length > 0 ? [] : urgent.length > 0 ? urgent : news;
    if (messages.length + back.length + fresh.length === 0) return;
    // Con un mensaje nuevo se dice el mensaje; las novedades quedan para la próxima vuelta.
    const byMessage = messages.length + back.length > 0;
    const said = byMessage ? [...messages, ...back].map(({ id }) => id) : fresh.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`));
    const alive = new Set([...pending.messages.map(({ id }) => id), ...pending.back.map(({ id }) => id), ...pending.topics.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`))]);
    window.localStorage.setItem(key, JSON.stringify({
      keys: [...told.keys.filter((item) => alive.has(item)), ...said],
      topicsAt: byMessage ? told.topicsAt : now,
      waitingAt: !byMessage && fresh.some(({ kind }) => kind === "waiting") ? now : told.waitingAt,
    } satisfies Told));
    const turn = nextTurn();
    const arrival = nextArrival();
    setNote({ arrival, senders: [...new Set(messages.map(({ sender }) => senderName(sender)))], back: back.map(({ product, customer }) => ({ product, customer })), topics: fresh.map(({ kind }) => kind), turn });
  }, [note, pending, staffId, visible]);

  // Pasaron 15 minutos y no ha ido a Novedades: Winky se le para en el centro de la pantalla.
  useEffect(() => {
    if (!pending || !visible) return;
    const key = unseenKey(staffId);
    const saved = readSaved(key, nothingUnseen);
    const now = Date.now();
    const all = [...pending.messages.map(({ id }) => id), ...pending.back.map(({ id }) => id), ...pending.topics.flatMap(({ kind, keys }) => keys.map((item) => `${kind}:${item}`))];
    const isQuiet = (item: string) => item.startsWith(`${quietKind}:`);
    const since = Object.fromEntries(all.map((item) => [item, onNews || (onOrders && isQuiet(item)) ? 0 : saved.since[item] ?? now]));
    const isLate = (item: string) => since[item] > 0 && now - since[item] >= lateMs;
    const insist = !onNews && now - saved.insistedAt >= lateMs && all.some((item) => isLate(item) && !isQuiet(item));
    // Los confirmados que nadie ha visto vuelven a sonar, sin parar el trabajo.
    const rungAt = !all.some((item) => isLate(item) && isQuiet(item)) || now - (saved.rungAt ?? 0) < lateMs || !playNotice() ? saved.rungAt : now;
    window.localStorage.setItem(key, JSON.stringify({ since, insistedAt: insist ? now : saved.insistedAt, times: onNews || !all.some(isLate) ? 0 : saved.times + (insist ? 1 : 0), rungAt } satisfies Unseen));
    if (onNews) setNote((current) => current?.late ? null : current);
    if (!insist) return;
    const messages = pending.messages.filter(({ id }) => isLate(id));
    setNote((current) => current ?? { late: true, arrival: nextArrival(), again: saved.times > 0, senders: [...new Set(messages.map(({ sender }) => senderName(sender)))], topics: pending.topics.filter(({ kind, keys }) => kind !== quietKind && keys.some((item) => isLate(`${kind}:${item}`))).map(({ kind }) => kind), turn: nextTurn() });
  }, [onNews, onOrders, pending, staffId, visible]);

  useEffect(() => {
    setHeard(false);
    setReady(false);
    if (!note) return;
    let active = true;
    let came = false;
    const speak = async () => {
      const { data } = await getSupabaseBrowserClient()!.auth.getSession();
      const voice = fetchVoice({ ...note, language: chosenLanguage() }, data.session?.access_token);
      voice.catch(() => {});
      // Primero pasa la bienvenida; después llega, con su sonido, y entonces ladra y habla.
      if (!came) {
        await arrive({ arrival: note.arrival, active: () => active, audible, say, show: () => setReady(true) });
        if (!active) return;
        came = true;
      }
      await audible();
      if (active) await say([bark, { source: voice }]);
    };
    async function attempt() {
      try {
        await speak();
        if (!active) return;
        setHeard(true);
      } catch (error) {
        if (!active) return;
        // El navegador le quitó la voz: vuelve a intentarlo con el próximo toque.
        if (error instanceof DOMException && error.name === "NotAllowedError") {
          lockVoice();
          return attempt();
        }
        setHeard(true);
        console.warn("No se pudo oír a Winky.", error);
      }
    }
    void attempt();
    return () => { active = false; hush(); };
  }, [audible, hush, note, say]);

  /** Los 15 minutos cuentan desde que dice que más tarde. */
  function later() {
    const key = unseenKey(staffId);
    window.localStorage.setItem(key, JSON.stringify({ ...readSaved(key, nothingUnseen), insistedAt: Date.now() }));
    setNote(null);
  }

  if (!note || !ready) return null;
  const kinds = kindsOf(note);
  const look = kinds.length === 1 ? lookOf(kinds[0]) : mixedLook;
  return (
    <WinkyStage key={note.turn} arrival={note.arrival} talking={talking} done={heard} title={note.late ? "Tiene novedades sin ver" : "Tiene un aviso nuevo"} text={noteText(note, language)} color={look.color}
      list={kinds.length > 0 && <span className="note-kinds">{kinds.map((kind) => <NewsIcon key={kind} kind={kind} />)}</span>}>
      <Link className="is-main" href={newsPage} onClick={() => setNote(null)}>Ver ahora</Link>
      <button type="button" onClick={later}>Más tarde</button>
    </WinkyStage>
  );
}
