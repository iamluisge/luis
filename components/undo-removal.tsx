"use client";

import { useEffect, useState } from "react";
import { undoSeconds } from "@/lib/ask-notices";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

const errors: Record<string, string> = {
  TOO_LATE: "Ya no se puede: el aviso le llegó al cliente. Agrégalo otra vez con «Editar pedido».",
  OUT_OF_STOCK: "Ya no quedan unidades: alguien las apartó en ese momento.",
  WRONG_STATUS: "Ese pedido ya cambió de estado. Recarga la página.",
};

/** El minuto que tiene quien quitó algo por error para volver a ponerlo, antes de que se le avise al cliente. */
export default function UndoRemoval({ order, onUndone }: { order: string; onUndone: (notice: string) => void }) {
  const [until] = useState(() => Date.now() + undoSeconds * 1000);
  const [left, setLeft] = useState(undoSeconds);
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  useEffect(() => {
    const timer = window.setInterval(() => setLeft(Math.max(0, Math.ceil((until - Date.now()) / 1000))), 500);
    return () => window.clearInterval(timer);
  }, [until]);

  async function undo() {
    setBusy(true);
    setErrorMessage("");
    const { error } = await getSupabaseBrowserClient()!.rpc("undo_order_removal", { p_order: order });
    setBusy(false);
    if (error) {
      console.error("No se pudo volver a poner el producto.", error);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261231050000_removal_notices.sql." : errors[Object.keys(errors).find((key) => error.message.includes(key)) ?? ""] ?? "No se pudo volver a poner. Inténtalo otra vez.");
    }
    window.dispatchEvent(new Event("winkel-orders"));
    onUndone("Se volvió a poner. Al cliente no se le avisa nada.");
  }

  if (errorMessage) return <p className="staff-error" role="alert">{errorMessage}</p>;
  if (left === 0) return null;
  return <p className="undo-removal"><span>¿Fue un error? El aviso sale en {left} s.</span><button className="staff-button" type="button" disabled={busy} onClick={() => void undo()}>{busy ? "Poniendo…" : "Volver a ponerlo"}</button></p>;
}
