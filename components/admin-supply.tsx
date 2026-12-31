"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { SupplyList, supplyHeaders, useSupply } from "@/components/supply-status";
import { reportBackground } from "@/lib/background-error";
import { canPost, type FoundGroup } from "@/lib/group-post";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { supplyGroupName, supplyGroups, supplyMissing, supplyProblem } from "@/lib/supply-groups";

type Member = { id: string; name: string; group: string | null };
type Setup = { suppliers: Member[]; routes: Member[] };
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** Qué suplidores y rutas van a cada grupo, y lo que se ha pedido. La empacadora solo ve lo pedido. */
export default function AdminSupply() {
  const staff = useStaff();
  const isAdmin = staff.role === "admin";
  const canUse = isAdmin || staff.role === "packer";
  const { requests, problem, control } = useSupply(null, canUse);
  const failed = requests?.filter(({ status }) => status === "failed").length ?? 0;
  if (!canUse) return <p>Tu puesto no tiene acceso a esta página.</p>;
  return (
    <div className="pub sup">
      <header className="pub-hero">
        <div><h1>Mercancía faltante</h1><p>Lo que no está en el almacén de Santiago, pedido a su grupo.</p></div>
        <dl>
          <div><dt>Unidades pedidas en 3 días</dt><dd>{requests ? requests.reduce((total, { quantity }) => total + quantity, 0) : "–"}</dd></div>
          <div><dt>No salieron</dt><dd>{requests ? failed : "–"}</dd></div>
        </dl>
      </header>
      {problem && <p className="pub-alert" role="alert">{problem}</p>}
      {isAdmin && <Groups />}
      <section className="pub-panel">
        <div className="pub-head"><div><h2>Lo que se ha pedido</h2><p>Lo de los últimos 3 días, y todo lo que no salió.</p></div></div>
        {requests?.length === 0 && <p>Todavía no se ha pedido nada. Se pide al preparar un pedido, con «Mandar la mercancía faltante».</p>}
        {requests && requests.length > 0 && <SupplyList requests={requests} withOrder onControl={control} />}
      </section>
    </div>
  );
}

function Groups() {
  const [groups, setGroups] = useState<FoundGroup[] | null>(null);
  const [setup, setSetup] = useState<Setup | null>(null);
  const [chosen, setChosen] = useState(supplyGroups[0].key);
  const [search, setSearch] = useState("");
  const [saved, setSaved] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const setupRef = useRef<Setup | null>(null);
  // Se guarda con cada toque, en orden, aunque se toquen varios seguidos.
  const queue = useRef<Promise<void>>(Promise.resolve());

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("supply_groups");
    if (error) {
      reportBackground("No se pudieron cargar los grupos.", error);
      return setErrorMessage(error.code === "PGRST202" ? supplyMissing : "No se pudieron cargar los suplidores. Recarga la página.");
    }
    setupRef.current = data as Setup;
    setSetup(setupRef.current);
  }, []);
  useEffect(() => {
    void load();
    let active = true;
    let timer = 0;
    const find = async () => {
      const answer = await supplyHeaders().then((headers) => fetch("/api/supply", { headers, cache: "no-store" })).then((response) => response.json() as Promise<{ groups?: FoundGroup[] }>).catch(() => null);
      if (!active) return;
      if (answer?.groups) setGroups(answer.groups);
      else timer = window.setTimeout(() => void find(), 15_000);
    };
    void find();
    return () => { active = false; window.clearTimeout(timer); };
  }, [load]);

  function toggle(kind: keyof Setup, member: Member) {
    const current = setupRef.current;
    if (!current) return;
    setSaved("");
    if (member.group && member.group !== chosen) return setErrorMessage(`${member.name} ya está en «${supplyGroupName(member.group)}». Quítalo de ese grupo primero.`);
    setErrorMessage("");
    const next = { ...current, [kind]: current[kind].map((one) => one.id === member.id ? { ...one, group: one.group ? null : chosen } : one) };
    setupRef.current = next;
    setSetup(next);
    const own = (members: Member[]) => members.filter(({ group }) => group === chosen).map(({ id }) => id);
    queue.current = queue.current.then(async () => {
      const { error } = await getSupabaseBrowserClient()!.rpc("save_supply_group", { p_group: chosen, p_suppliers: own(next.suppliers), p_routes: own(next.routes) });
      if (!error) return setSaved(`✓ Guardado: ${member.name}`);
      console.error("No se pudo guardar el grupo.", error);
      setErrorMessage(error.message.includes("IN_OTHER_GROUP") ? "Ya está en otro grupo. Quítalo de allá primero." : "No se pudo guardar. Inténtalo otra vez.");
      await load();
    });
  }

  const status = groups?.find(({ key }) => key === chosen);
  const words = plain(search).split(/\s+/).filter(Boolean);
  const chips = (kind: keyof Setup, members: Member[]) => (
    <div className="sup-chips" role="group" aria-label={kind === "suppliers" ? "Suplidores" : "Rutas"}>
      {members.map((member) => {
        const other = member.group && member.group !== chosen ? supplyGroupName(member.group) : "";
        return <button key={member.id} type="button" aria-pressed={member.group === chosen} aria-disabled={Boolean(other)} onClick={() => toggle(kind, member)}><span translate="no">{member.name}</span>{other && <small>En <span translate="no">{other}</span></small>}</button>;
      })}
    </div>
  );
  const count = (kind: keyof Setup, key: string) => setup?.[kind].filter(({ group }) => group === key).length ?? 0;
  const parts = (key: string) => [[count("suppliers", key), "suplidor", "suplidores"], [count("routes", key), "ruta", "rutas"]].filter(([total]) => total).map(([total, one, many]) => `${total} ${total === 1 ? one : many}`).join(" · ");
  const suppliers = setup?.suppliers.filter(({ name }) => words.every((word) => plain(name).includes(word))) ?? [];
  return (
    <section className="pub-panel">
      <div className="pub-head"><div><h2>Grupos</h2><p>Toca un grupo y elige qué suplidores y qué rutas le tocan. Lo de un suplidor con grupo va a ese grupo; lo demás, al grupo de la ruta del pedido.</p></div></div>
      <div className="pub-groups sup-groups" role="group" aria-label="Grupos">
        {supplyGroups.map(({ key, name }) => {
          const group = groups?.find((one) => one.key === key);
          return (
            <button key={key} type="button" aria-pressed={key === chosen} data-shut={group && !canPost(group) || undefined} onClick={() => { setChosen(key); setErrorMessage(""); setSaved(""); }}>
              <strong translate="no">{name}</strong>
              <span>{!setup ? "…" : parts(key) || "Sin suplidores ni rutas"}</span>
              <small>{!group ? "Buscando…" : canPost(group) ? "Listo" : group.name === null ? "No está en WhaTicket" : "Falta que alguien escriba"}</small>
            </button>
          );
        })}
      </div>
      {status && supplyProblem(status) && <p className="pub-alert sup-gap" role="alert"><strong translate="no">{supplyGroupName(chosen)}</strong>: {supplyProblem(status)}</p>}
      {errorMessage && <p className="pub-alert sup-gap" role="alert">{errorMessage}</p>}
      {setup && <>
        <div className="sup-title"><h3>Suplidores de <span translate="no">{supplyGroupName(chosen)}</span></h3><em role="status">{saved}</em></div>
        <input className="sup-search" type="search" aria-label="Buscar suplidor" placeholder="Buscar suplidor" value={search} onChange={(event) => setSearch(event.target.value)} />
        {suppliers.length === 0 && <p>No hay suplidores con ese nombre.</p>}
        {chips("suppliers", suppliers)}
        <div className="sup-title"><h3>Rutas de <span translate="no">{supplyGroupName(chosen)}</span></h3></div>
        {chips("routes", setup.routes)}
      </>}
    </section>
  );
}
