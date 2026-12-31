"use client";

import Image from "next/image";
import { useCallback, useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { clock, hoursText } from "@/lib/attendance";
import { longDay } from "@/lib/calendar";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Idle = { id: string; name: string; day: string; since: string; asked_at: string; answered_at: string | null; returned_at: string | null; signed: boolean; answer: string | null; forgiven: boolean; charged: boolean; minutes: number; paid: boolean; remote?: boolean };

/** Las veces que Winky preguntó por falta de actividad: el dueño ve las de todos y puede perdonarlas; cada empleado, las suyas. */
export default function IdleList({ isOwner, remote = false }: { isOwner: boolean; remote?: boolean }) {
  const [rows, setRows] = useState<Idle[] | null>(null);
  const [signature, setSignature] = useState<{ id: string; image: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_idle_list");
    if (error) {
      reportBackground("No se pudo cargar el tiempo sin actividad.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228220000_idle_watch.sql." : "No se pudo cargar. Recarga la página.");
    }
    setRows(data as Idle[]);
  }, []);
  useEffect(() => void load(), [load]);

  async function judge(row: Idle, verdict: "forgiven" | "charged" | null) {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("owner_judge_idle", { p_id: row.id, p_verdict: verdict });
    if (error) {
      console.error("No se pudo cambiar el descuento.", error);
      setErrorMessage(error.message.includes("PERIOD_PAID") ? "Esa quincena ya está pagada." : "No se pudo guardar. Inténtalo otra vez.");
    } else await load();
    setBusy(false);
  }

  async function seeSignature(row: Idle) {
    if (signature?.id === row.id) return setSignature(null);
    setErrorMessage("");
    const { data, error } = await getSupabaseBrowserClient()!.rpc("staff_idle_signature", { p_id: row.id });
    if (error || !data) {
      console.error("No se pudo abrir la firma.", error);
      return setErrorMessage("No se pudo abrir la firma. Inténtalo otra vez.");
    }
    setSignature({ id: row.id, image: data as string });
  }

  return (
    <section className="staff-card" id="justificaciones">
      <h2>Tiempo sin actividad</h2>
      <p>{isOwner ? "Con 5 minutos sin trabajar en el sistema, Winky pregunta qué pasa. Si no contestan en 1 minuto, se les cierra la sesión y se descuenta todo: esos 5 minutos, el de espera y lo que tarden en volver a entrar. Mover el mouse o cambiar de pantalla no cuenta: tiene que ser un apartado, un cliente, un pedido, un producto… Mientras llenan un producto o una compra también cuenta, hasta 30 minutos sin guardar." : remote ? "Trabajar es guardar algo: un apartado, un cliente, un pedido, un producto… Llenar un producto o una compra también cuenta, hasta 30 minutos sin guardar. Mover el mouse no. Con 5 minutos sin trabajar, Winky te pregunta qué pasa. Si no contestas en 1 minuto, se cierra tu sesión y ese tiempo no te cuenta. Contestar sin guardar nada cuenta dos veces seguidas; después, el tiempo se detiene hasta que trabajes en el sistema." : "Trabajar es guardar algo: un apartado, un cliente, un pedido, un producto… Llenar un producto o una compra también cuenta, hasta 30 minutos sin guardar. Mover el mouse no. Con 5 minutos sin trabajar, Winky te pregunta qué pasa. Si no contestas en 1 minuto, se cierra tu sesión y ese tiempo se descuenta hasta que vuelvas a entrar."}</p>
      {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
      <ul className="staff-list">
        {rows?.map((row) => (
          <li key={row.id}>
            <span>
              <strong>{isOwner && `${row.name} · `}{longDay(row.day)}</strong>
              <small>Sin trabajar desde las {clock(row.since)} · {row.returned_at ? `volvió a entrar a las ${clock(row.returned_at)}` : row.answered_at ? `contestó a las ${clock(row.answered_at)}` : "no ha vuelto a entrar"}</small>
              {row.answer && <small>«{row.answer}»</small>}
              {row.forgiven ? <small className="is-extra">{row.answer ? "Justificación aceptada" : "Perdonado"}: no se descuenta</small> : row.remote ? <small className={row.minutes > 0 ? "order-due" : undefined}>{row.minutes > 0 ? `${hoursText(row.minutes)} no te cuentan para tu horario` : row.answer ? "Contestaste a tiempo" : "Este rato no te cuenta para tu horario"}</small> : row.minutes === 0 ? row.answer && <small>Contestó a tiempo: no se descuenta{isOwner && ", a menos que la rechaces"}</small> : <small className="order-due">{row.charged && "Justificación rechazada · "}Se descuentan {hoursText(row.minutes)}{row.signed ? " · Firmado" : row.returned_at ? " · Falta su firma" : ""}{!row.paid && row.answer && !row.charged && (isOwner ? " · Por decidir" : " · El administrador la está revisando")}</small>}
              {signature?.id === row.id && <Image className="idle-signature" src={signature.image} alt={`Firma de ${row.name}`} width={800} height={360} unoptimized />}
            </span>
            <span className="staff-row-buttons">
              {row.signed && <button type="button" onClick={() => void seeSignature(row)}>{signature?.id === row.id ? "Ocultar firma" : "Ver firma"}</button>}
              {isOwner && !row.paid && (row.forgiven || row.charged
                ? <button type="button" disabled={busy} onClick={() => void judge(row, null)}>Deshacer</button>
                : <>
                  {(row.answer || row.minutes > 0) && <button type="button" disabled={busy} onClick={() => void judge(row, "forgiven")}>{row.answer ? "Aceptar" : "Perdonar"}</button>}
                  {row.answer && <button type="button" disabled={busy} onClick={() => void judge(row, "charged")}>Rechazar</button>}
                </>)}
            </span>
          </li>
        ))}
        {rows?.length === 0 && <li>No hay nada en los últimos 15 días.</li>}
      </ul>
    </section>
  );
}
