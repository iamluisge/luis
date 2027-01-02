import { readFile } from "node:fs/promises";
import { join } from "node:path";
import { ImageResponse } from "next/og";
import { alertReasons, alertTitle, strikeReason, type CustomerAlert } from "@/lib/customer-alert";

const width = 1080;
const red = "#ff2448";

/** La alerta como foto para WhatsApp (solo en el servidor): la misma que el cliente ve en la web. */
export async function alertPhoto(alert: CustomerAlert) {
  const file = (...path: string[]) => readFile(join(process.cwd(), "public", ...path));
  const [cover, medium, heavy] = await Promise.all([file("correo", alert.kind === "cancelled" ? "alerta.jpg" : "policia.jpg"), file("letras", "outfit-500.ttf"), file("letras", "outfit-800.ttf")]);
  const height = alert.kind === "cancelled" ? 1350 : 1310;
  /** Cada grupo va en su caja: el dibujante no entiende los fragmentos de React. */
  const center = { display: "flex", justifyContent: "center", textAlign: "center" } as const;
  const response = new ImageResponse(
    <div style={{ width, height, display: "flex", flexDirection: "column", alignItems: "center", color: "#fff", fontFamily: "Outfit", fontWeight: 500, background: "#120a11" }}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={`data:image/jpeg;base64,${cover.toString("base64")}`} alt="" width={width} height={600} />
      <div style={{ ...center, marginTop: 14, fontSize: alert.kind === "cancelled" ? 118 : 96, fontWeight: 800, lineHeight: 1.1, textShadow: `0 0 36px ${red}` }}>{alertTitle(alert)}</div>
      {alert.kind === "cancelled" && <div style={{ ...center, marginTop: 6, fontSize: 44 }}>Tu código de cliente fue cancelado</div>}
      <div style={{ ...center, maxWidth: 960, marginTop: 24, padding: "14px 40px", border: `3px solid ${red}`, borderRadius: 99, background: "#ff244829", fontSize: 40, fontWeight: 800 }}>{alert.badge}</div>
      {alert.kind === "cancelled" ? (
        <div style={{ width: 960, marginTop: 34, display: "flex", flexDirection: "column", gap: 26 }}>
          <div style={{ display: "flex", justifyContent: "space-between" }}>{alertReasons.map((text) => <div key={text} style={{ ...center, width: 304, height: 118, padding: "0 14px", alignItems: "center", border: "2px solid #ffffff33", borderRadius: 26, background: "#ffffff14", fontSize: 32, lineHeight: 1.2 }}>{text}</div>)}</div>
          <div style={{ height: 220, display: "flex", flexDirection: "column", alignItems: "center", justifyContent: "center", border: `3px solid ${red}`, borderRadius: 32, background: "linear-gradient(120deg, #ff244859, #ffffff12)", fontSize: 36, textAlign: "center" }}>
            {alert.permanent ? <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}><div style={{ display: "flex", fontSize: 50, fontWeight: 800 }}>Cancelación definitiva</div><div style={{ display: "flex" }}>Este código ya no puede reactivarse.</div></div>
              : <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}><div style={{ display: "flex" }}>Para volver a comprar, reactívalo con un depósito de</div><div style={{ display: "flex", fontSize: 104, fontWeight: 800, lineHeight: 1.1 }}>RD$390</div></div>}
          </div>
        </div>
      ) : <div style={{ display: "flex", flexDirection: "column", alignItems: "center" }}>
        <div style={{ ...center, width: 900, marginTop: 28, fontSize: 38, lineHeight: 1.35 }}>{strikeReason}</div>
        <div style={{ marginTop: 30, display: "flex", gap: 34 }}>{[1, 2, 3].map((step) => (
          <div key={step} style={{ width: 118, height: 118, display: "flex", alignItems: "center", justifyContent: "center", border: `5px solid ${step <= alert.total ? red : "#ffffff59"}`, borderRadius: 99, background: step <= alert.total ? "#d3082c" : "#ffffff0f", color: "#ffffffb3", fontSize: 54, fontWeight: 800 }}>
            {step <= alert.total ? <svg width="58" height="58" viewBox="0 0 24 24" fill="none" stroke="#fff" strokeWidth="4" strokeLinecap="round"><path d="M5 5l14 14M19 5L5 19" /></svg> : `${step}`}
          </div>
        ))}</div>
        <div style={{ ...center, width: 920, marginTop: 30, fontSize: 38, fontWeight: 800, lineHeight: 1.35 }}>Al tercero se cancela tu código. Reactivarlo cuesta RD$390.</div>
      </div>}
      <div style={{ position: "absolute", top: 0, left: 0, width, height, display: "flex", border: `10px solid ${red}` }} />
    </div>,
    { width, height, fonts: [{ name: "Outfit", data: medium, weight: 500 }, { name: "Outfit", data: heavy, weight: 800 }] },
  );
  return response.arrayBuffer();
}
