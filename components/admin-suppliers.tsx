"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { formatPhone } from "@/lib/dominican-republic";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Supplier = { id: string; name: string; phone: string | null; is_active: boolean };

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();

export default function AdminSuppliers() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [suppliers, setSuppliers] = useState<Supplier[] | null>(null);
  const [editing, setEditing] = useState<Supplier | null>(null);
  const [formOpen, setFormOpen] = useState(false);
  const [name, setName] = useState("");
  const [phone, setPhone] = useState("");
  const [search, setSearch] = useState("");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  /** El que se está por eliminar, hasta que lo confirme. */
  const [removing, setRemoving] = useState("");
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("suppliers").select("id, name, phone, is_active").is("deleted_at", null).order("name");
    if (error) {
      reportBackground("No se pudieron cargar los suplidores.", error);
      setErrorMessage("No se pudieron cargar los suplidores. Recarga la página.");
      return;
    }
    setSuppliers(data);
  }, [supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);
  useLive(["settings"], load, { on: isAdmin });

  if (!isAdmin) return <p>Solo la administración puede ver los suplidores.</p>;

  function openForm(supplier: Supplier | null) {
    setEditing(supplier);
    setName(supplier?.name ?? "");
    setPhone(supplier?.phone ? formatPhone(supplier.phone) : "");
    setNotice("");
    setErrorMessage("");
    setFormOpen(true);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function save(change: () => PromiseLike<{ error: { code: string } | null }>, success: string) {
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await change();
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar el suplidor.", error);
      setErrorMessage(error.code === "23505" ? "Ya existe un suplidor con ese nombre." : "No se pudo guardar el suplidor. Inténtalo otra vez.");
      return;
    }
    setNotice(success);
    setRemoving("");
    setFormOpen(false);
    await load();
  }

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    const digits = phone.replace(/\D/g, "");
    if (digits && (digits.length < 7 || digits.length > 15)) {
      setErrorMessage("Revisa el teléfono: faltan o sobran dígitos.");
      return;
    }
    const row = { name: name.trim().replace(/\s+/g, " ").toLocaleUpperCase("es"), phone: digits || null };
    const table = supabase.from("suppliers");
    await save(() => editing ? table.update(row).eq("id", editing.id) : table.insert(row), `Suplidor ${row.name} guardado.`);
  }

  const query = plain(search.trim());
  const queryDigits = query.replace(/[\s()+.-]/g, "");
  const visible = (suppliers ?? []).filter((supplier) => plain(supplier.name).includes(query) || (/^\d+$/.test(queryDigits) && supplier.phone?.includes(queryDigits)));

  return (
    <>
      <div className="staff-heading">
        <div><h1>Suplidores</h1><p className="staff-lead">{suppliers ? `${suppliers.length} suplidores` : "Cargando…"}</p></div>
        {!formOpen && <button className="staff-button" type="button" onClick={() => openForm(null)}>Registrar suplidor</button>}
      </div>
      {notice && <p className="staff-card" role="status">{notice}</p>}
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}

      {formOpen && (
        <form className="staff-card staff-form" onSubmit={submit}>
          <h2>{editing ? `Editar ${editing.name}` : "Registrar suplidor"}</h2>
          <label>Nombre<input required minLength={2} maxLength={80} value={name} onChange={(event) => setName(event.target.value)} /></label>
          <label>Teléfono (opcional)<input type="tel" value={phone} onChange={(event) => setPhone(event.target.value)} /></label>
          <div className="staff-form-buttons">
            <button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar"}</button>
            <button className="staff-button is-light" type="button" onClick={() => { setFormOpen(false); setErrorMessage(""); }}>Volver</button>
          </div>
        </form>
      )}

      <section className="staff-card">
        <label className="staff-field">Buscar por nombre o teléfono<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        <ul className="staff-list staff-suppliers">
          {visible.map((supplier) => (
            <li key={supplier.id}>
              <strong>{supplier.name}</strong>
              <span>{supplier.phone ? formatPhone(supplier.phone) : "Sin teléfono"}</span>
              <span>{!supplier.is_active && <span className="staff-pill is-out">Inactivo</span>}</span>
              {removing === supplier.id ? <span className="staff-row-buttons" role="alert">
                <strong>¿Eliminar a {supplier.name}? Sus compras y productos no se borran.</strong>
                <button className="is-danger" type="button" disabled={busy} onClick={() => supabase && void save(() => supabase.rpc("admin_delete_supplier", { p_supplier: supplier.id }), `Suplidor ${supplier.name} eliminado.`)}>{busy ? "Eliminando…" : "Sí, eliminar"}</button>
                <button type="button" autoFocus onClick={() => setRemoving("")}>No</button>
              </span> : <span className="staff-row-buttons">
                <button type="button" aria-label={`Editar ${supplier.name}`} onClick={() => openForm(supplier)}>Editar</button>
                <button
                  type="button"
                  disabled={busy}
                  aria-label={`${supplier.is_active ? "Desactivar" : "Activar"} ${supplier.name}`}
                  onClick={() => supabase && void save(
                    () => supabase.from("suppliers").update({ is_active: !supplier.is_active }).eq("id", supplier.id),
                    `Suplidor ${supplier.name} ${supplier.is_active ? "desactivado" : "activado"}.`,
                  )}
                >
                  {supplier.is_active ? "Desactivar" : "Activar"}
                </button>
                <button className="is-danger" type="button" disabled={busy} aria-label={`Eliminar ${supplier.name}`} onClick={() => setRemoving(supplier.id)}>Eliminar</button>
              </span>}
            </li>
          ))}
        </ul>
        {suppliers && visible.length === 0 && <p>No hay suplidores con esa búsqueda.</p>}
      </section>
    </>
  );
}
