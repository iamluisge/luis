import Image from "next/image";
import type { Translate } from "@/lib/i18n";

const steps = ["Leyendo la foto…", "Recorriendo el catálogo…", "Comparando los detalles…"];

/** Mientras se busca por foto: un láser recorre la foto y se va diciendo lo que se hace. */
export default function PhotoScan({ src, note, t = (text) => text, onCancel }: { src: string; note?: string; t?: Translate; onCancel: () => void }) {
  return (
    <section className="photo-scan" aria-busy="true">
      <div className="photo-scan-frame" aria-hidden="true">
        <i className="photo-scan-ring" /><i className="photo-scan-ring" />
        <div><Image src={src} alt="" width={240} height={240} unoptimized /><i className="photo-scan-laser" /><i className="photo-scan-dot" /><i className="photo-scan-dot" /><i className="photo-scan-dot" /></div>
        <i className="photo-scan-corners" />
      </div>
      <div className="photo-scan-text">
        <strong role="status">{t("Buscando tu artículo")}</strong>
        <p aria-hidden="true">{steps.map((step) => <span key={step}>{t(step)}</span>)}</p>
        <i className="photo-scan-bar" aria-hidden="true" />
        {note && <small>{note}</small>}
        <button type="button" onClick={onCancel}>{t("Cancelar")}</button>
      </div>
    </section>
  );
}
