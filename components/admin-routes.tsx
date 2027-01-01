"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import SearchPicker from "@/components/search-picker";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { weekdays, weekOrder, type DeliveryDay } from "@/lib/calendar";
import { provinces, zones } from "@/lib/dominican-republic";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Rate = { province: string; sector: string; amount: number };
type Area = { province: string; sector: string; route_id: string };
type Route = { id: string; name: string; is_active: boolean };

const money = (amount: number) => new Intl.NumberFormat("es-DO", { style: "currency", currency: "DOP" }).format(amount);

/** Costo de envío de un lugar: se guarda al salir de la casilla. */
function RateField({ label, amount, inherited, disabled, onSave }: { label: string; amount: number | null; inherited: string; disabled: boolean; onSave: (amount: number | null) => void }) {
  const [value, setValue] = useState(amount === null ? "" : String(amount));
  return (
    <label className="staff-field">{label}
      <input type="number" inputMode="decimal" min={0} step="0.01" placeholder={inherited} disabled={disabled} value={value} onChange={(event) => setValue(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") event.currentTarget.blur(); }}
        onBlur={(event) => {
          if (!event.target.validity.valid) return;
          const next = value.trim() === "" ? null : Number(value);
          if (next !== amount) onSave(next);
        }} />
    </label>
  );
}

/** Los siete días para marcar. */
function DayPicker({ label, days, disabled, onChange }: { label: string; days: number[]; disabled: boolean; onChange: (day: number, on: boolean) => void }) {
  return <div className="day-picker" role="group" aria-label={label}>{weekOrder.map((day) => <button key={day} type="button" aria-pressed={days.includes(day)} aria-label={weekdays[day]} title={weekdays[day]} disabled={disabled} onClick={() => onChange(day, !days.includes(day))}>{weekdays[day].slice(0, 3)}</button>)}</div>;
}

const cleanName = (name: string) => name.trim().replace(/\s+/g, " ").toLocaleUpperCase("es");

export default function AdminRoutes() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [routes, setRoutes] = useState<Route[] | null>(null);
  const [areas, setAreas] = useState<Area[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [confirmDays, setConfirmDays] = useState<{ route_id: string; weekday: number }[]>([]);
  const [deliveryDays, setDeliveryDays] = useState<DeliveryDay[]>([]);
  const [province, setProvince] = useState("");
  const [newName, setNewName] = useState("");
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null);
  const [search, setSearch] = useState("");
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const [{ data, error }, { data: areaRows, error: areaError }, { data: rateRows, error: rateError }, { data: confirmRows, error: confirmError }, { data: dayRows, error: dayError }] = await Promise.all([
      supabase.from("delivery_routes").select("id, name, is_active"),
      supabase.from("delivery_route_areas").select("province, sector, route_id"),
      supabase.from("delivery_rates").select("province, sector, amount"),
      supabase.from("route_days").select("route_id, weekday"),
      supabase.from("delivery_days").select("province, sector, weekday"),
    ]);
    if (error || areaError || rateError || confirmError || dayError) {
      reportBackground("No se pudieron cargar las rutas.", error ?? areaError ?? rateError ?? confirmError ?? dayError);
      setMessage("No se pudieron cargar las rutas. Recarga la página.");
      return;
    }
    setAreas(areaRows as Area[]);
    setRates(rateRows as Rate[]);
    setConfirmDays(confirmRows as { route_id: string; weekday: number }[]);
    setDeliveryDays(dayRows as DeliveryDay[]);
    setRoutes((data as Route[]).sort((first, second) => first.name.localeCompare(second.name, "es", { numeric: true })));
  }, [supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);
  useLive(["settings"], load, { on: isAdmin && !busy });

  if (!isAdmin) return <p>Solo la administración puede cambiar las rutas.</p>;

  async function save(change: () => PromiseLike<{ error: { code: string } | null }>, success: string) {
    setBusy(true);
    setMessage("");
    const { error } = await change();
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la ruta.", error);
      setMessage(error.code === "23505" ? "Ya existe una ruta con ese nombre." : "No se pudo guardar la ruta. Inténtalo otra vez.");
      return false;
    }
    setMessage(success);
    await load();
    return true;
  }

  async function addRoute(event: FormEvent) {
    event.preventDefault();
    const name = cleanName(newName);
    if (!supabase || name.length < 2) return;
    if (await save(() => supabase.from("delivery_routes").insert({ name }), `Ruta ${name} agregada.`)) setNewName("");
  }

  async function renameRoute(event: FormEvent) {
    event.preventDefault();
    if (!supabase || !editing) return;
    const name = cleanName(editing.name);
    if (name.length < 2) return;
    if (await save(() => supabase.from("delivery_routes").update({ name }).eq("id", editing.id), `Ruta guardada como ${name}.`)) setEditing(null);
  }

  const rateOf = (place: string, zone: string) => {
    const rate = rates.find((item) => item.province === place && item.sector === zone);
    return rate ? Number(rate.amount) : null;
  };

  function rateField(place: string, zone: string, label: string) {
    const amount = rateOf(place, zone);
    const inherited = (zone && place ? rateOf(place, "") : null) ?? (place ? rateOf("", "") : null);
    return (
      <RateField key={`${place}|${zone}|${amount}`} label={label} amount={amount} disabled={busy}
        inherited={inherited === null ? "Sin costo" : `Igual: ${money(inherited)}`}
        onSave={(next) => supabase && void save(
          () => supabase.rpc("admin_set_delivery_rate", { p_province: place, p_sector: zone, p_amount: next }),
          `Envío de ${zone || place || "todo el país"}: ${next === null ? "sin tarifa propia" : money(next)}.`,
        )} />
    );
  }

  // Un municipio sin días propios usa los de su provincia.
  function deliveryPicker(zone: string) {
    const own = deliveryDays.filter((day) => day.province === province && day.sector === zone).map((day) => day.weekday);
    const place = zone || province;
    return (
      <div className="staff-field">Días de entrega{zone && own.length === 0 && <small>Los de la provincia</small>}
        <DayPicker label={`Días de entrega de ${place}`} days={own} disabled={busy} onChange={(day, on) => supabase && void save(
          () => supabase.rpc("admin_set_delivery_days", { p_province: province, p_sector: zone, p_days: on ? [...own, day] : own.filter((item) => item !== day) }),
          `Días de entrega de ${place}: guardado.`,
        )} />
      </div>
    );
  }

  function areaSelect(zone: string) {
    const routeId = areas.find((area) => area.province === province && area.sector === zone)?.route_id ?? "";
    return (
      <div className="staff-area" key={zone}>
      <label className="staff-field">{zone || "Toda la provincia"}
        <select
          disabled={busy}
          value={routeId}
          onChange={(event) => supabase && void save(
            () => supabase.rpc("admin_set_route_area", { p_province: province, p_sector: zone, p_route: event.target.value || null }),
            `${zone || "Toda la provincia"} (${province}): guardado.`,
          )}
        >
          <option value="" disabled={!zone}>{zone ? "Igual que la provincia" : "Elige la ruta"}</option>
          {routes?.filter((route) => (route.is_active && route.name !== "SIN RUTA") || route.id === routeId).map((route) => <option key={route.id} value={route.id}>{route.name}</option>)}
        </select>
      </label>
      {rateField(province, zone, "Costo de envío (RD$)")}
      {deliveryPicker(zone)}
      </div>
    );
  }

  const query = search.trim().toLocaleLowerCase("es");
  const visible = (routes ?? []).filter((route) => route.name !== "SIN RUTA" && route.name.toLocaleLowerCase("es").includes(query));

  return (
    <>
      <div className="staff-heading"><div><h1>Rutas</h1><p className="staff-lead">Rutas de entrega de Winkel.</p></div></div>
      {message && <p className="staff-card" role="status">{message}</p>}
      {routes && (
        <>
          <section className="staff-card">
            <h2>Zonas, rutas, costo de envío y días de entrega</h2>
            <p>Los clientes reciben su ruta y su costo de envío según lo que elijas aquí. Si cambias una zona, sus clientes cambian de ruta solos. El envío es gratis desde RD$10,000 en productos sin oferta.</p>
            {rateField("", "", "Costo de envío general, para todo lo que no tenga el suyo (RD$)")}
            <div className="staff-field">
              <SearchPicker label="Provincia" name="Provincia" required={false} options={provinces.map((name) => ({ id: name, name }))} value={province} placeholder="Elige la provincia" searching="Escribe para buscar" empty="No hay ninguna zona con ese nombre." onChange={setProvince} />
            </div>
            {province && <div className="staff-areas">{["", ...zones[province]].map(areaSelect)}</div>}
          </section>
          <div className="staff-toolbar">
            <label className="staff-field">Buscar ruta<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
            <form onSubmit={addRoute}>
              <label className="staff-field">Nueva ruta<input required minLength={2} maxLength={80} value={newName} onChange={(event) => setNewName(event.target.value)} /></label>
              <button className="staff-button" type="submit" disabled={busy}>Agregar</button>
            </form>
          </div>
          <section className="staff-card"><h2>Días en que se preparan los pedidos de cada ruta</h2><p>Marca los días en cada ruta. Ese día, los clientes con un apartado reciben el aviso para finalizar su pedido, y la vendedora ve la ruta al entrar. La fecha aproximada de entrega es el primer día de entrega después de ese día.</p></section>
          <ul className="staff-routes" aria-label={`${visible.length} rutas`}>
            {visible.map((route) => (
              <li className={`staff-card${route.is_active ? "" : " is-inactive"}`} key={route.id}>
                {editing?.id === route.id ? (
                  <form onSubmit={renameRoute}>
                    <input autoFocus required minLength={2} maxLength={80} aria-label={`Nuevo nombre de ${route.name}`} value={editing.name} onChange={(event) => setEditing({ id: route.id, name: event.target.value })} />
                    <button type="submit" disabled={busy}>Guardar</button>
                    <button type="button" onClick={() => setEditing(null)}>Cancelar</button>
                  </form>
                ) : (
                  <>
                    <strong>{route.name}{!route.is_active && <small> Inactiva</small>}</strong>
                    <DayPicker label={`Días en que se confirma ${route.name}`} days={confirmDays.filter((day) => day.route_id === route.id).map((day) => day.weekday)} disabled={busy} onChange={(day, on) => supabase && void save(
                      () => on ? supabase.from("route_days").insert({ route_id: route.id, weekday: day }) : supabase.from("route_days").delete().eq("route_id", route.id).eq("weekday", day),
                      `${route.name}: ${on ? "se confirma" : "ya no se confirma"} los ${weekdays[day]}.`,
                    )} />
                    <button type="button" aria-label={`Editar ${route.name}`} onClick={() => setEditing({ id: route.id, name: route.name })}>Editar</button>
                    <button
                      type="button"
                      disabled={busy}
                      aria-label={`${route.is_active ? "Desactivar" : "Activar"} ${route.name}`}
                      onClick={() => {
                        // Sus clientes se quedarían sin ruta.
                        const places = areas.filter((area) => area.route_id === route.id).map((area) => area.sector || area.province);
                        if (route.is_active && places.length > 0) {
                          window.scrollTo({ top: 0, behavior: "smooth" });
                          return setMessage(`${route.name} no se puede desactivar todavía: sus clientes se quedarían sin ruta. Primero pasa a otra ruta: ${places.join(", ")}.`);
                        }
                        if (supabase) void save(
                        () => supabase.from("delivery_routes").update({ is_active: !route.is_active }).eq("id", route.id),
                        `Ruta ${route.name} ${route.is_active ? "desactivada" : "activada"}.`,
                        );
                      }}
                    >
                      {route.is_active ? "Desactivar" : "Activar"}
                    </button>
                  </>
                )}
              </li>
            ))}
          </ul>
          {visible.length === 0 && <p>No hay rutas con ese nombre.</p>}
        </>
      )}
    </>
  );
}
