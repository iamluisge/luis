"use client";

import { useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import type { Translate } from "@/lib/i18n";
import { bankAccountColumns, type BankAccount } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Cuentas donde se transfiere. Con "amount" indica también cuánto. */
export default function BankAccounts({ amount, t }: { amount?: string; t: Translate }) {
  const [accounts, setAccounts] = useState<BankAccount[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [copied, setCopied] = useState("");

  useEffect(() => {
    let active = true;
    void getSupabaseBrowserClient()?.from("bank_accounts").select(bankAccountColumns).eq("is_active", true).order("created_at").returns<BankAccount[]>().then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar las cuentas bancarias.", error);
      if (!active) return;
      setFailed(Boolean(error) || data?.length === 0);
      setAccounts(data ?? []);
    });
    return () => { active = false; };
  }, []);

  return (
    <div className="bank-accounts">
      {amount && <p className="bank-amount"><span>{t("Monto a transferir")}</span><strong>{amount}</strong></p>}
      {failed && <p className="cart-price-note is-error" role="alert">{t("No pudimos mostrar las cuentas bancarias. Comunícate con Winkel antes de transferir.")}</p>}
      {accounts?.map((account) => (
        <div className="bank-account" key={account.id}>
          <span><strong>{account.bank}</strong> · {t(account.kind === "Ahorros" ? "Cuenta de ahorros" : "Cuenta corriente")}</span>
          <span className="bank-number">
            <strong>{account.number}</strong>
            <button type="button" onClick={() => void navigator.clipboard.writeText(account.number).then(() => setCopied(account.id), (error) => console.error("No se pudo copiar la cuenta.", error))}>{t(copied === account.id ? "Copiado" : "Copiar")}</button>
          </span>
          <span>{account.holder}{account.document && <> · {account.document}</>}</span>
        </div>
      ))}
    </div>
  );
}
