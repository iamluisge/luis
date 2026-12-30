"use client";

import { useState } from "react";
import { benefitTexts, pointsFor } from "@/lib/benefits";
import type { Translate } from "@/lib/i18n";
import { money } from "@/lib/orders";
import type { ServerCart } from "@/lib/use-cart";

/** El cupón y los puntos de un apartado: los pone el cliente en la web o el personal por él. */
export default function CartBenefits({ cart, staff = false, disabled, earning, onChange, t }: {
  cart: ServerCart;
  staff?: boolean;
  disabled: boolean;
  /** Lo que se le factura en productos: de ahí salen los puntos que gana. */
  earning: number;
  onChange: (points: boolean | null, coupon: string | null) => Promise<void>;
  t: Translate;
}) {
  const [code, setCode] = useState("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const locked = disabled || busy;
  const points = Number(cart.points);
  const minimum = Number(cart.points_minimum);
  const enough = points >= minimum;
  const count = (amount: number) => amount.toLocaleString("en-US");

  async function change(usePoints: boolean | null, coupon: string | null) {
    setBusy(true);
    setErrorMessage("");
    try {
      await onChange(usePoints, coupon);
      setCode("");
    } catch (error) {
      const { message = "", details } = error as { message?: string; details?: string };
      const known = (Object.keys(benefitTexts) as (keyof typeof benefitTexts)[]).find((key) => message.includes(key)) ?? "SAVE_FAILED";
      if (known === "SAVE_FAILED") console.error("No se pudo aplicar el descuento.", error);
      setErrorMessage(known === "COUPON_MINIMUM" && Number(details) > 0 ? t("Este cupón es para compras desde {amount}.", { amount: money(Number(details)) }) : t(benefitTexts[known]));
    }
    setBusy(false);
  }
  const apply = () => { if (code.trim() && !locked) void change(null, code); };

  return (
    <div className="cart-benefits">
      {cart.coupon ? (
        <p>
          <span>🏷️ {t("Cupón {code}", { code: cart.coupon.code })}{cart.coupon.problem ? <small className="is-error">{t(benefitTexts[cart.coupon.problem])}</small> : <small>{t("Aplicado")}</small>}</span>
          <button type="button" disabled={locked} onClick={() => void change(null, "")}>{t("Quitar")}</button>
        </p>
      ) : (
        <div className="cart-coupon">
          <input aria-label={t("Código del cupón")} placeholder={t("¿Tienes un cupón?")} autoComplete="off" autoCapitalize="characters" maxLength={30} value={code} onChange={(event) => setCode(event.target.value)} onKeyDown={(event) => { if (event.key === "Enter") { event.preventDefault(); apply(); } }} />
          <button type="button" disabled={locked || !code.trim()} onClick={apply}>{t("Aplicar")}</button>
        </div>
      )}
      <p>
        <span>⭐ {t(staff ? "Tiene {count} Winky puntos" : "Tienes {count} Winky puntos", { count: count(points) })}
          <small className={cart.points_used > 0 ? "is-off" : undefined}>{cart.points_used > 0 ? t("Usando {count}: {amount} menos", { count: count(cart.points_used), amount: money(cart.points_used) }) : enough ? t("Valen {amount} de descuento", { amount: money(points) }) : t("Se pueden usar desde {minimum}. Faltan {missing}.", { minimum: count(minimum), missing: count(minimum - points) })}</small>
        </span>
        {(enough || cart.use_points) && <button type="button" disabled={locked} onClick={() => void change(!cart.use_points, null)}>{t(cart.use_points ? "No usarlos" : "Usar Winky puntos")}</button>}
      </p>
      {pointsFor(earning) > 0 && <small>{t(staff ? "Con este pedido gana {count} Winky puntos cuando se le entregue." : "Con este pedido ganas {count} Winky puntos cuando lo recibas.", { count: count(pointsFor(earning)) })}</small>}
      {errorMessage && <small className="is-error" role="alert">{errorMessage}</small>}
    </div>
  );
}
