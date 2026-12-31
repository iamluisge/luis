"use client";

import { useEffect, useRef, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { money, shortDate } from "@/lib/orders";
import { bankAccountColumns, voucherBucket, type BankAccount, type CheckedVoucher, type VoucherReading } from "@/lib/payments";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Match = { id: string; status: "submitted" | "approved" | "rejected"; amount: number; created_at: string; reference: string | null; same_photo?: boolean | null; /** Vacío: fue para activar un código. */ order_number: number | null; customer: string; customer_code: string };
const matchStates = { submitted: "sin revisar", approved: "ya confirmado", rejected: "rechazado" };
const digits = (value: string) => value.replace(/\D/g, "");

/**
 * El comprobante, lo que la inteligencia artificial lee en él y quién lo envió antes.
 * La referencia se usa por dentro para encontrar repetidos; no todos los comprobantes la traen.
 * Llama a "onChecked" si se puede confirmar, o con null si no.
 */
export default function VoucherCheck({ path, paymentId, expected, saved, readOnly = false, onChecked }: {
  path: string;
  paymentId?: string;
  expected: number;
  saved?: { reading: VoucherReading | null; reference: string | null; image_hash: string | null };
  /** Ya se decidió: solo se consulta. */
  readOnly?: boolean;
  onChecked: (voucher: CheckedVoucher | null) => void;
}) {
  const [url, setUrl] = useState("");
  const [reading, setReading] = useState<VoucherReading | null>(saved?.reading ?? null);
  const [reference, setReference] = useState(saved?.reference ?? "");
  const [hash, setHash] = useState(saved?.image_hash ?? null);
  const [state, setState] = useState<"reading" | "read" | "unread">(saved?.image_hash ? (saved.reading ? "read" : "unread") : "reading");
  const [checked, setChecked] = useState<{ key: string; matches: Match[] } | null>(null);
  const [failed, setFailed] = useState(false);
  const [accounts, setAccounts] = useState<BankAccount[]>([]);
  const wasRead = useRef(readOnly || Boolean(saved?.image_hash));
  const notify = useRef(onChecked);
  notify.current = onChecked;

  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    let active = true;
    void supabase.storage.from(voucherBucket).createSignedUrl(path, 1800).then(({ data, error }) => {
      if (error) console.error("No se pudo abrir el comprobante.", error);
      else if (active) setUrl(data.signedUrl);
    });
    void supabase.from("bank_accounts").select(bankAccountColumns).returns<BankAccount[]>().then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar las cuentas.", error);
      else if (active) setAccounts(data);
    });
    if (!wasRead.current) void (async () => {
      let result: { hash: string | null; reading: VoucherReading | null } = { hash: null, reading: null };
      try {
        const { data } = await supabase.auth.getSession();
        const response = await fetch("/api/voucher-reading", {
          method: "POST",
          headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" },
          body: JSON.stringify({ path }),
        });
        if (!response.ok) throw new Error(`HTTP ${response.status}`);
        result = await response.json() as typeof result;
      } catch (error) {
        reportBackground("No se pudo leer el comprobante.", error);
      }
      if (!active) return;
      setHash(result.hash);
      setReading(result.reading);
      setReference((current) => current || (result.reading?.reference ?? ""));
      setState(result.reading ? "read" : "unread");
      // Sin lectura no se guarda, para intentarlo otra vez la próxima.
      if (paymentId && result.reading) {
        const { error } = await supabase.rpc("admin_save_voucher_reading", { p_payment: paymentId, p_reading: result.reading, p_reference: result.reading.reference, p_hash: result.hash });
        if (error) console.error("No se pudo guardar la lectura del comprobante.", error);
      }
    })();
    return () => { active = false; };
  }, [path, paymentId]);

  const key = `${reference.trim()}|${hash ?? ""}`;
  useEffect(() => {
    const supabase = getSupabaseBrowserClient();
    if (!supabase || readOnly || state === "reading") return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const { data, error } = await supabase.rpc("voucher_matches", { p_reference: reference, p_hash: hash, p_except: paymentId ?? null });
      if (!active) return;
      if (error) console.error("No se pudo comparar el comprobante.", error);
      setFailed(Boolean(error));
      setChecked(error ? null : { key: `${reference.trim()}|${hash ?? ""}`, matches: data as Match[] });
    }, 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [hash, paymentId, readOnly, reference, state]);

  const matches = checked?.key === key ? checked.matches : null;
  const used = matches?.some((match) => match.status === "approved") ?? false;
  const amount = reading?.amount ?? null;
  const comparable = reference.trim() !== "" || hash !== null;
  const samePhoto = matches?.some((match) => match.status === "approved" && match.same_photo) ?? false;
  const ready = comparable && matches !== null && !used;
  useEffect(() => {
    notify.current(ready ? { reference: reference.trim(), hash, amount } : null);
  }, [amount, hash, ready, reference]);

  const wrongAmount = expected > 0 && reading?.amount != null && Math.abs(reading.amount - expected) >= 0.01;
  // Muchos comprobantes solo enseñan los últimos dígitos de la cuenta.
  const lastDigits = digits(reading?.account ?? "").slice(-4);
  const wrongAccount = lastDigits.length === 4 && accounts.length > 0 && !accounts.some((account) => digits(account.number).endsWith(lastDigits));

  return (
    <div className="voucher-check">
      {url && (
        <a href={url} target="_blank" rel="noreferrer" title="Abrir en grande">
          {/* Foto privada con enlace temporal: no pasa por el optimizador de imágenes. */}
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt="Comprobante de la transferencia" />
        </a>
      )}
      {state === "reading" && !readOnly && <p role="status">La inteligencia artificial está leyendo el comprobante…</p>}
      {state === "unread" && !readOnly && <p className="voucher-warning">No se pudo leer el comprobante. Revisa tú en la foto el monto y la cuenta.</p>}
      {matches && matches.length > 0 && (
        <div className="voucher-alert" role="alert">
          <strong>{used ? "⚠ Posible estafa: este comprobante ya se confirmó" : "⚠ Este comprobante ya fue enviado antes"}</strong>
          <ul>{matches.map((match) => <li key={match.id}>Lo envió <b>{match.customer}</b> ({match.customer_code}) {match.order_number ? `en el pedido N.º ${match.order_number}` : "para activar su código"}, el {shortDate(match.created_at)}, por {money(Number(match.amount))} · {matchStates[match.status]}</li>)}</ul>
          {used && <p>No se puede confirmar dos veces el mismo depósito.</p>}
          {/* La lectura puede confundir la referencia con otro número que se repite. */}
          {used && !samePhoto && <button className="staff-button is-light" type="button" onClick={() => setReference("")}>Comparé las dos fotos: es otro depósito</button>}
        </div>
      )}
      {matches?.length === 0 && comparable && <p className="voucher-good" role="status">✓ Nadie ha enviado este comprobante antes.</p>}
      {(failed || (state === "unread" && !comparable && !readOnly)) && <p className="staff-error" role="alert">No se pudo comparar con los comprobantes anteriores. Cierra e inténtalo otra vez.</p>}
      {reading && !reading.is_voucher && <p className="voucher-warning">Esta foto no parece un comprobante bancario.</p>}
      {wrongAmount && <p className="voucher-warning">El comprobante dice {money(reading.amount!)} y deben ser {money(expected)}.</p>}
      {wrongAccount && <p className="voucher-warning">La cuenta que recibe termina en {lastDigits} y no es una de las tuyas.</p>}
      {reading && <p className="voucher-data">{[reading.amount !== null && money(reading.amount), reading.bank, reading.date, reading.sender && `Envía: ${reading.sender}`].filter(Boolean).join(" · ")}</p>}
      {readOnly && reference && <p>Referencia: <strong>{reference}</strong></p>}
    </div>
  );
}
