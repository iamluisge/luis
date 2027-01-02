"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { gentleLoop } from "@/lib/gentle-loop";
import { formatPhone } from "@/lib/dominican-republic";
import { clockTime, money, orderStatuses, plainDate, type OrderStatus } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import RemindUnconfirmed from "@/components/remind-unconfirmed";
import { canRemind, reminderWay, type Unconfirmed } from "@/lib/unconfirmed";
import { devices, parts, PersonRow, type Person } from "@/components/live-people";

export type ListName = "online" | "making" | "registered_today" | "unconfirmed" | "registered" | "visitors_today" | "held" | "started_today" | "confirmed_today";
type Row = {
  id: string; name: string | null; customer: string | null; code: string | null; phone: string | null; at: string;
  pending?: boolean; doing?: Person["doing"]; device?: Person["device"];
  number?: number; status?: OrderStatus; source?: string; seller?: string | null; units?: number | null; total?: number | null; items?: string[] | null;
} & Partial<Pick<Unconfirmed, "email" | "verified" | "email_ok" | "told" | "told_at">>;
const empty: Record<ListName, string> = {
  online: "Ahora mismo no hay nadie en la página.",
  making: "Ahora mismo nadie está apartando.",
  registered_today: "Hoy no se ha registrado nadie.",
  unconfirmed: "Nadie lleva 5 minutos o más sin terminar su registro.",
  registered: "Todavía no hay cuentas.",
  visitors_today: "Hoy no ha entrado nadie.",
  held: "No hay apartados abiertos.",
  started_today: "Hoy no se ha empezado ningún pedido.",
  confirmed_today: "Hoy no se ha confirmado ningún pedido.",
};
/** A quién se le escribe y por dónde. */
const asReminded = (row: Row) => ({ verified: Boolean(row.verified), email_ok: row.email_ok, phone: row.phone, told: row.told ?? null, told_at: row.told_at ?? null });
const tellings = { waiting: "WhatsApp en espera", sending: "Enviando el WhatsApp", failed: "El WhatsApp no salió" };
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Lo que hay detrás de un cuadro de «En vivo»: quiénes son. Se actualiza junto con la pantalla. */
export default function LiveList({ name, title, tone, people, online, now, onClose }: { name: ListName; title: string; tone: string; people: Person[]; online: number; now: string; onClose: () => void }) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [rows, setRows] = useState<Row[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [search, setSearch] = useState("");
  const [picked, setPicked] = useState<Record<string, boolean>>({});

  useEffect(() => { dialog.current?.showModal(); }, []);
  useEffect(() => {
    if (name === "online") return;
    let active = true;
    const stop = gentleLoop(async () => {
      try {
        const { data, error } = await getSupabaseBrowserClient()!.rpc("live_list", { p_what: name });
        if (error) throw error;
        if (active) { setRows(data as Row[]); setFailed(false); }
        return true;
      } catch (error) {
        reportBackground("No se pudo abrir la lista de «En vivo».", error);
        if (active) setFailed(true);
        return false;
      }
    });
    return () => { active = false; stop(); };
  }, [name]);

  const wanted = plain(search.trim());
  const fits = (row: { name: string | null; code: string | null; phone?: string | null; number?: number }) => !wanted
    || plain(`${row.name ?? ""} ${row.code ?? ""} ${row.phone ?? ""} ${row.phone ? formatPhone(row.phone) : ""} ${row.number ?? ""}`).includes(wanted);
  const loaded = name === "online" ? people : rows;
  const shownPeople = people.filter(fits);
  const shown = (rows ?? []).filter(fits);
  const able = name === "unconfirmed" ? (rows ?? []).filter((row) => canRemind(asReminded(row), Date.parse(now))) : [];
  const isPicked = (row: Row) => picked[row.id] ?? true;
  const nothing = loaded !== null && (name === "online" ? shownPeople : shown).length === 0;

  return (
    <dialog ref={dialog} className="live-dialog" data-tone={tone} aria-labelledby="live-dialog-title" onClose={onClose} onClick={(event) => { if (event.target === event.currentTarget) event.currentTarget.close(); }}>
      <div>
        <header>
          <h2 id="live-dialog-title">{title}</h2>
          <button type="button" aria-label="Cerrar" onClick={() => dialog.current?.close()}><svg viewBox="0 0 24 24" aria-hidden="true"><path d="M6 6l12 12M18 6 6 18" /></svg></button>
        </header>
        {(loaded?.length ?? 0) > 6 && <input type="search" aria-label="Buscar" placeholder="Nombre, teléfono o código" value={search} onChange={(event) => setSearch(event.target.value)} />}
        {name === "unconfirmed" && rows && rows.length > 0 && <RemindUnconfirmed chosen={able.filter(isPicked).map((row) => row.id)} emails={able.filter((row) => isPicked(row) && reminderWay(asReminded(row)) === "email").length} able={able.length} waiting={rows.filter((row) => row.told === "waiting").length} onAll={(on) => setPicked(Object.fromEntries(able.map((row) => [row.id, on])))} />}
        {failed && <p className="att-note is-problem" role="alert">No se pudo actualizar. Lo estoy intentando otra vez.</p>}
        {!loaded && !failed && <p className="att-note">Cargando…</p>}
        {nothing && <p className="att-note">{wanted ? "No encontré a nadie con eso." : empty[name]}</p>}
        <ul className="live-list">
          {name === "online"
            ? shownPeople.map((person) => <PersonRow key={person.id} person={person} now={now} />)
            : shown.map((row) => (
              <PersonRow key={row.id} now={now} person={row} pick={able.includes(row) ? <input type="checkbox" className="live-pick" aria-label={`Elegir a ${row.name}`} checked={isPicked(row)} onChange={(event) => setPicked({ ...picked, [row.id]: event.target.checked })} /> : undefined} side={<><span>{plainDate(row.at)}</span><span>{clockTime(row.at)}</span></>}>
                {row.phone && <span>{formatPhone(row.phone)}</span>}
                {row.pending !== undefined && <b data-tone={row.pending ? "red" : "green"}>{row.pending ? "No ha confirmado el correo" : "Correo confirmado"}</b>}
                {row.email && <span translate="no">{row.email}</span>}
                {row.verified !== undefined && <b data-tone="red">{row.email_ok ? "Le falta confirmar el WhatsApp" : row.verified ? "Le falta confirmar el correo" : "No ha confirmado ni el correo ni el WhatsApp"}</b>}
                {row.told === "sent" ? <b data-tone="green">{`${row.email_ok ? "Correo" : "WhatsApp"} enviado: ${plainDate(row.told_at!)}, ${clockTime(row.told_at!)}`}</b> : row.told && <b data-tone={row.told === "failed" ? "red" : "amber"}>{tellings[row.told]}</b>}
                {row.doing && <span>{parts[row.doing]}</span>}
                {row.device && <span>{devices[row.device]}</span>}
                {row.status && <>
                  <b>{`${row.units ?? 0} ${row.units === 1 ? "unidad" : "unidades"} · ${money(Number(row.total ?? 0))}`}</b>
                  <span>{row.source === "web" ? "Página web" : row.seller || "Tienda"}</span>
                  {row.items && row.items.length > 0 && <details><summary>Ver mercancía</summary><ul translate="no">{row.items.map((item, index) => <li key={index}>{item}</li>)}</ul></details>}
                  <Link className="live-order" href={`/admin/pedidos?estado=${row.status}`}>{`Pedido ${row.number}`}<em>{orderStatuses[row.status]}</em></Link>
                </>}
              </PersonRow>
            ))}
        </ul>
        {name === "online" && online > people.length && <p className="att-note">{`Y ${online - people.length} más.`}</p>}
        {name !== "online" && rows?.length === 300 && <p className="att-note">Aquí salen los 300 más recientes.</p>}
      </div>
    </dialog>
  );
}
