"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { supplyMissing, supplyProblems, type SupplyRequest } from "@/lib/supply-groups";

export const supplyHeaders = async () => {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  return { Authorization: `Bearer ${data.session?.access_token ?? ""}`, "Content-Type": "application/json" };
};
/** Pide que salga lo que está en fila. Sigue aunque se cierre la página: lo que quede sale en el próximo minuto. */
const run = () => supplyHeaders().then((headers) => fetch("/api/supply/run", { method: "POST", headers, keepalive: true })).catch((error: unknown) => console.warn("No se pudo pedir que salga la mercancía faltante.", error));

/** Cómo va lo que se pidió a los grupos, de un pedido o de todos. Mientras haya algo en fila, lo hace salir. */
export function useSupply(order: string | null, active: boolean) {
  const [requests, setRequests] = useState<SupplyRequest[] | null>(null);
  const [problem, setProblem] = useState("");
  const running = useRef(false);

  const load = useCallback(async () => {
    const { data, error } = await getSupabaseBrowserClient()!.rpc("supply_state", { p_order: order });
    if (error) {
      reportBackground("No se pudo saber cómo va la mercancía faltante.", error);
      return setProblem(error.code === "PGRST202" ? supplyMissing : "No se pudo saber cómo van los mensajes. Recarga la página.");
    }
    setProblem("");
    setRequests(data as SupplyRequest[]);
  }, [order]);

  useEffect(() => { if (active) void load(); }, [active, load]);
  useLive(["orders"], load, { on: active });
  const isSending = requests?.some(({ status }) => status === "waiting") ?? false;
  useEffect(() => {
    if (!isSending) return;
    const push = () => {
      void load();
      if (running.current) return;
      running.current = true;
      void run().finally(() => { running.current = false; });
    };
    push();
    const timer = window.setInterval(push, 2000);
    return () => window.clearInterval(timer);
  }, [isSending, load]);

  const control = useCallback(async (id: number, action: "again" | "done") => {
    const { error } = await getSupabaseBrowserClient()!.rpc("control_supply", { p_id: id, p_action: action });
    if (error) { console.error("No se pudo cambiar el mensaje.", error); return setProblem("No se pudo hacer el cambio. Inténtalo otra vez."); }
    await load();
  }, [load]);
  return { requests, problem, load, control };
}

const states = { waiting: "Enviando…", sent: "✓ Enviado", failed: "No salió" };

export function SupplyList({ requests, withOrder, onControl }: { requests: SupplyRequest[]; withOrder?: boolean; onControl: (id: number, action: "again" | "done") => Promise<void> }) {
  const [busy, setBusy] = useState(0);
  const control = async (id: number, action: "again" | "done") => {
    setBusy(id);
    await onControl(id, action);
    setBusy(0);
  };
  return (
    <ul className="sup-list">
      {requests.map((request) => (
        <li key={request.id} data-state={request.status}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {request.photo ? <img src={request.photo} alt="" loading="lazy" decoding="async" /> : <span className="sup-nophoto">Sin foto</span>}
          <div>
            <strong><b>{request.quantity} ×</b> <span translate="no">{request.name}</span></strong>
            <small>{withOrder && <>Pedido N.º {request.order} · </>}<span translate="no">{request.group}</span> · {shortDate(request.at)}{withOrder && request.by && <> · <span translate="no">{request.by}</span></>}</small>
            {request.status === "failed" && <>
              <p role="alert">{supplyProblems[request.problem ?? ""] ?? supplyProblems.rejected}</p>
              <span className="sup-actions">
                <button className="pub-button is-blue" type="button" disabled={busy === request.id} onClick={() => void control(request.id, "again")}>Mandar otra vez</button>
                <button className="pub-button is-green" type="button" disabled={busy === request.id} onClick={() => void control(request.id, "done")}>Ya salió</button>
              </span>
            </>}
          </div>
          <em>{states[request.status]}</em>
        </li>
      ))}
    </ul>
  );
}
