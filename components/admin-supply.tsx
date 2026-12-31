"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import { SupplyList, supplyHeaders, useSupply } from "@/components/supply-status";
import { reportBackground } from "@/lib/background-error";
import { type FoundGroup } from "@/lib/group-post";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { supplyGroups, supplyMissing, supplyProblem } from "@/lib/supply-groups";

type Member = { id: string; name: string; group: string | null };
type Setup = { suppliers: Member[]; routes: Member[] };
const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

/** A qué grupo va la mercancía de cada suplidor y la de cada ruta, y lo que se ha pedido. La empacadora solo ve lo pedido. */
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
  /** El grupo que se está viendo; vacío, todos los suplidores. */
  const [chosen, setChosen] = useState("");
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

  /** Lo cambia de grupo de una vez: sale del que tenía y entra en el nuevo. */
  function move(kind: keyof Setup, member: Member, group: string | null) {
    const before = setupRef.current;
    if (!before || member.group === group) return;
    setSaved("");
    setErrorMessage("");
    const next = { ...before, [kind]: before[kind].map((one) => one.id === member.id ? { ...one, group } : one) };
    setupRef.current = next;
    setSetup(next);
    const save = (key: string) => {
      const own = (members: Member[]) => members.filter((one) => one.group === key).map(({ id }) => id);
      return getSupabaseBrowserClient()!.rpc("save_supply_group", { p_group: key, p_suppliers: own(next.suppliers), p_routes: own(next.routes) });
    };
    queue.current = queue.current.then(async () => {
      for (const key of [member.group, group]) {
        if (!key) continue;
        const { error } = await save(key);
        if (!error) continue;
        reportBackground("No se pudo guardar el grupo.", error);
        setErrorMessage(`No se pudo guardar el grupo de ${member.name}. Elígelo otra vez.`);
        return load();
      }
      setSaved(member.id);
    });
  }

  const words = plain(search).split(/\s+/).filter(Boolean);
  const rows = (kind: keyof Setup, members: Member[], none: string) => (
    <ul className="sup-rows">
      {members.map((member) => (
        <li key={member.id} data-set={member.group !== null || undefined}>
          <label htmlFor={`grupo-${member.id}`}><span translate="no">{member.name}</span><em role="status">{saved === member.id && "✓ Guardado"}</em></label>
          <select id={`grupo-${member.id}`} value={member.group ?? ""} onChange={(event) => move(kind, member, event.target.value || null)}>
            <option value="">{none}</option>
            {supplyGroups.map(({ key, name }) => <option key={key} value={key} translate="no">{name}</option>)}
          </select>
        </li>
      ))}
    </ul>
  );
  const count = (kind: keyof Setup, key: string) => setup?.[kind].filter(({ group }) => group === key).length ?? 0;
  const parts = (key: string) => [[count("suppliers", key), "suplidor", "suplidores"], [count("routes", key), "ruta", "rutas"]].filter(([total]) => total).map(([total, one, many]) => `${total} ${total === 1 ? one : many}`).join(" · ");
  const suppliers = setup?.suppliers.filter(({ name, group }) => (!chosen || group === chosen) && words.every((word) => plain(name).includes(word))) ?? [];
  return <>
    <section className="pub-panel">
      <div className="pub-head"><div><h2>¿A qué grupo va cada suplidor?</h2><p>Elige el grupo al lado de cada suplidor. Se guarda solo y lo puedes cambiar cuando quieras. Con «Grupo de la ruta», va al grupo de la ruta del pedido.</p></div></div>
      {errorMessage && <p className="pub-alert sup-gap" role="alert">{errorMessage}</p>}
      {!setup && !errorMessage && <p role="status">Cargando…</p>}
      {setup && <>
        <div className="sup-filters">
          <input className="sup-search" type="search" aria-label="Buscar suplidor" placeholder="Buscar suplidor" value={search} onChange={(event) => setSearch(event.target.value)} />
          <select aria-label="Ver los suplidores de un grupo" value={chosen} onChange={(event) => setChosen(event.target.value)}>
            <option value="">Ver todos los suplidores</option>
            {supplyGroups.map(({ key, name }) => <option key={key} value={key} translate="no">{name}</option>)}
          </select>
        </div>
        {suppliers.length === 0 && <p>{chosen && words.length === 0 ? "Ningún suplidor va a ese grupo todavía." : "No hay suplidores con ese nombre."}</p>}
        {rows("suppliers", suppliers, "Grupo de la ruta")}
      </>}
    </section>
    {setup && <section className="pub-panel">
      <div className="pub-head"><div><h2>¿A qué grupo va cada ruta?</h2><p>Se usa cuando el suplidor no tiene un grupo elegido.</p></div></div>
      {rows("routes", setup.routes, "Winkel Pedidos Santiago")}
    </section>}
    <section className="pub-panel">
      <div className="pub-head"><div><h2>Estado de los grupos</h2><p>Si uno no está listo, los pedidos esperan hasta que se arregle.</p></div></div>
      <ul className="sup-states">
        {supplyGroups.map(({ key, name }) => {
          const group = groups?.find((one) => one.key === key);
          const problem = group ? supplyProblem(group) : "";
          return <li key={key} data-shut={Boolean(problem) || undefined}><strong translate="no">{name}</strong><span>{!setup ? "…" : parts(key) || "Sin suplidores ni rutas"}</span><small>{!group ? "Buscando…" : problem || "✓ Listo"}</small></li>;
        })}
      </ul>
    </section>
  </>;
}
