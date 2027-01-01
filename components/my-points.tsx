"use client";

import { useCallback, useEffect, useState } from "react";
import { reportBackground } from "@/lib/background-error";
import { pointsMoveNames, type PointsMove } from "@/lib/benefits";
import type { Translate } from "@/lib/i18n";
import { useMineChanged } from "@/lib/live-store";
import { money, shortDate } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

/** Los puntos del cliente, en Mi cuenta. */
export default function MyPoints({ t }: { t: Translate }) {
  const [points, setPoints] = useState<{ balance: number; minimum: number; movements: PointsMove[] } | null>(null);
  const load = useCallback(() => {
    void getSupabaseBrowserClient()!.rpc("my_points").then(({ data, error }) => {
      if (error) reportBackground("No se pudieron cargar los puntos.", error);
      else setPoints(data as typeof points);
    });
  }, []);
  useEffect(load, [load]);
  useMineChanged(load);
  if (!points) return null;
  const count = (amount: number) => amount.toLocaleString("en-US");
  const missing = points.minimum - points.balance;
  return (
    <div className="my-points">
      <h3><span aria-hidden="true">★</span> {t("Mis Winky puntos")}</h3>
      <p><strong>{count(points.balance)}</strong> {t("Winky puntos")}</p>
      <progress aria-label={t("Mis Winky puntos")} max={points.minimum} value={Math.min(points.balance, points.minimum)} />
      <small>{missing > 0 ? t("Te faltan {missing} para poder usarlos.", { missing: count(missing) }) : t("Ya puedes usarlos en tu carrito: valen {amount} de descuento.", { amount: money(points.balance) })}</small>
      <small>{t("Ganas 1 Winky punto por cada RD$100 que compras. Cada Winky punto vale RD$1 y se usan desde {minimum}.", { minimum: count(points.minimum) })}</small>
      {points.movements.length > 0 && (
        <details><summary>{t("Ver movimientos")}</summary>
          <ul>{points.movements.map((move) => <li key={move.id}><strong>{move.amount > 0 ? "+" : "−"}{count(Math.abs(move.amount))}</strong> {t(pointsMoveNames[move.kind])}{move.order_number && ` · N.º ${move.order_number}`}<small>{shortDate(move.created_at)}</small></li>)}</ul>
        </details>
      )}
    </div>
  );
}
