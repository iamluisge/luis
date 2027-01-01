"use client";

import { useCallback, useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { bankAccountColumns, type BankAccount } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const emptyAccount = { bank: "", kind: "Ahorros", number: "", holder: "", document: "" };

export default function AdminBankAccounts() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [accounts, setAccounts] = useState<BankAccount[] | null>(null);
  const [form, setForm] = useState(emptyAccount);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  const load = useCallback(async () => {
    if (!supabase) return;
    const { data, error } = await supabase.from("bank_accounts").select(bankAccountColumns).order("created_at").returns<BankAccount[]>();
    if (error) {
      reportBackground("No se pudieron cargar las cuentas.", error);
      setErrorMessage("No se pudieron cargar las cuentas. Recarga la página.");
    } else setAccounts(data);
  }, [supabase]);

  useEffect(() => {
    if (isAdmin) void load();
  }, [isAdmin, load]);
  useLive(["settings"], load, { on: isAdmin });

  if (!isAdmin) return <p>Solo la administración puede ver esta pantalla.</p>;

  async function add(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.from("bank_accounts").insert({ ...form, bank: form.bank.trim(), number: form.number.trim(), holder: form.holder.trim(), document: form.document.trim() || null });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la cuenta.", error);
      setErrorMessage(error.code === "23505" ? "Ese número de cuenta ya está registrado." : "No se pudo guardar la cuenta. Revisa los datos.");
      return;
    }
    setForm(emptyAccount);
    await load();
  }

  async function show(account: BankAccount) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.from("bank_accounts").update({ is_active: !account.is_active }).eq("id", account.id);
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar la cuenta.", error);
      setErrorMessage("No se pudo cambiar la cuenta. Inténtalo otra vez.");
      return;
    }
    await load();
  }

  return (
    <>
      <div className="staff-heading"><div><h1>Cuentas bancarias</h1><p className="staff-lead">Los clientes ven las cuentas activas al pagar por transferencia.</p></div></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        {!accounts && !errorMessage && <p>Cargando…</p>}
        {accounts?.length === 0 && <p>Todavía no hay cuentas.</p>}
        <ul className="staff-list">
          {accounts?.map((account) => (
            <li key={account.id}>
              <span><strong>{account.bank} · {account.number}</strong><br />{account.kind} · {account.holder}{account.document && ` · ${account.document}`}</span>
              <span className="staff-row-buttons">
                {!account.is_active && <span className="staff-pill is-out">Oculta</span>}
                <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void show(account)}>{account.is_active ? "Ocultar" : "Mostrar"}</button>
              </span>
            </li>
          ))}
        </ul>
      </section>
      <section className="staff-card">
        <h2>Agregar cuenta</h2>
        <form className="staff-form" onSubmit={add}>
          <label className="staff-field">Banco<input required minLength={2} maxLength={80} value={form.bank} onChange={(event) => setForm({ ...form, bank: event.target.value })} /></label>
          <label className="staff-field">Tipo<select value={form.kind} onChange={(event) => setForm({ ...form, kind: event.target.value })}><option>Ahorros</option><option>Corriente</option></select></label>
          <label className="staff-field">Número de cuenta<input required inputMode="numeric" pattern="[0-9\-]{5,30}" title="Solo números y guiones" value={form.number} onChange={(event) => setForm({ ...form, number: event.target.value })} /></label>
          <label className="staff-field">Titular<input required minLength={2} maxLength={120} value={form.holder} onChange={(event) => setForm({ ...form, holder: event.target.value })} /></label>
          <label className="staff-field">Cédula o RNC del titular<input maxLength={30} value={form.document} onChange={(event) => setForm({ ...form, document: event.target.value })} /></label>
          <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>Guardar cuenta</button></div>
        </form>
      </section>
    </>
  );
}
