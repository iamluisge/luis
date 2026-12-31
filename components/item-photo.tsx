"use client";

import Image from "next/image";
import { useState, type ReactNode } from "react";
import { reportBackground } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type VariantPhotos = {
  color: string;
  design: string;
  inventory_products: { inventory_variant_images: { color: string; storage_path: string; sort_order: number }[] };
};

/** El nombre de un artículo: al pulsarlo muestra sus fotos en grande. */
export default function ItemPhoto({ variantId, paths, name, onClose, children }: { variantId?: string; /** Las fotos, cuando ya se conocen: el cliente no puede buscarlas. */ paths?: string[]; name: string; onClose?: () => void; children: ReactNode }) {
  const [open, setOpen] = useState(false);
  const [photos, setPhotos] = useState<string[] | null>(null);
  const [failed, setFailed] = useState(false);

  async function show() {
    const supabase = getSupabaseBrowserClient();
    if (!supabase) return;
    setOpen(true);
    setFailed(false);
    const urls = (files: string[]) => files.map((path) => supabase.storage.from("product-images").getPublicUrl(path).data.publicUrl);
    if (paths) return setPhotos(urls(paths));
    const { data, error } = await supabase.from("inventory_variants")
      .select("color, design, inventory_products(inventory_variant_images(color, storage_path, sort_order))")
      .eq("id", variantId!).single<VariantPhotos>();
    if (error) {
      reportBackground("No se pudo cargar la foto del artículo.", error);
      setFailed(true);
      return;
    }
    // Las fotos van por color o, si no tiene, por diseño. Sin foto propia se muestran las del producto.
    const all = [...data.inventory_products.inventory_variant_images].sort((first, second) => first.sort_order - second.sort_order);
    const own = all.filter((photo) => photo.color === (data.color || data.design));
    setPhotos(urls((own.length > 0 ? own : all).map((photo) => photo.storage_path)));
  }

  function close() {
    setOpen(false);
    onClose?.();
  }

  return (
    <>
      <button className="item-photo-button" type="button" title="Ver la foto" onClick={() => void show()}>{children}</button>
      {open && (
        <div className="staff-dialog" onClick={(event) => { if (event.target === event.currentTarget) close(); }} onKeyDown={(event) => { if (event.key === "Escape") close(); }}>
          <div className="item-photo" role="dialog" aria-modal="true" aria-label={`Foto de ${name}`}>
            <h2>{name}</h2>
            {failed ? <p role="alert">No se pudo cargar la foto. Inténtalo otra vez.</p>
              : !photos ? <p>Cargando…</p>
                : photos.length === 0 ? <p>Este artículo todavía no tiene foto.</p>
                  : photos.map((photo) => <Image key={photo} src={photo} alt={name} width={600} height={600} sizes="440px" />)}
            <button className="staff-button is-light" type="button" autoFocus onClick={close}>Cerrar</button>
          </div>
        </div>
      )}
    </>
  );
}
