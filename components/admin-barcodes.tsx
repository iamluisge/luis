"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import Barcode, { barcodeBars } from "@/components/barcode";
import { PrintJob } from "@/components/print";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Variant = { id: string; color: string; design: string; size: string; stock: number; barcode: string; inventory_products: { name: string } };
const optionOf = (variant: Variant) => [variant.color, variant.design, variant.size].filter(Boolean).join(" · ");

function VariantRow({ variant, onSaved, onPrint }: { variant: Variant; onSaved: (barcode: string) => void; onPrint: (copies: number) => void }) {
  const supabase = getSupabaseBrowserClient();
  const [barcode, setBarcode] = useState(variant.barcode);
  const [copies, setCopies] = useState(String(Math.max(1, variant.stock)));
  const [message, setMessage] = useState("");
  const [busy, setBusy] = useState(false);

  async function save(event: FormEvent) {
    event.preventDefault();
    if (!supabase) return;
    setBusy(true);
    const { error } = await supabase.rpc("admin_set_barcode", { p_variant: variant.id, p_barcode: barcode });
    setBusy(false);
    if (error) {
      if (error.code !== "23505" && error.code !== "23514") console.error("No se pudo guardar el código de barra.", error);
      setMessage(error.code === "23505" ? "Ese código ya lo tiene otro artículo." : error.code === "23514" ? "Usa de 4 a 32 letras o números." : "No se pudo guardar. Inténtalo otra vez.");
      return;
    }
    setMessage("Guardado.");
    onSaved(barcode.trim());
  }

  const name = [variant.inventory_products.name, optionOf(variant)].filter(Boolean).join(" · ");
  return (
    <li>
      <span><strong>{variant.inventory_products.name}</strong><small>{optionOf(variant)} · {variant.stock} en existencia</small></span>
      <form onSubmit={save}>
        <input aria-label={`Código de barra de ${name}`} value={barcode} onChange={(event) => { setBarcode(event.target.value); setMessage(""); }} />
        <button className="staff-button is-light" type="submit" disabled={busy || barcode.trim() === variant.barcode}>Guardar</button>
        {message && <small role="status">{message}</small>}
      </form>
      {barcodeBars(variant.barcode) ? (
        <form onSubmit={(event) => { event.preventDefault(); onPrint(Number(copies)); }}>
          <input required type="number" min={1} max={500} aria-label={`Etiquetas de ${name}`} value={copies} onChange={(event) => setCopies(event.target.value)} />
          <button className="staff-button" type="submit">Imprimir etiquetas</button>
        </form>
      ) : <small>Usa el código que ya trae el artículo.</small>}
    </li>
  );
}

export default function AdminBarcodes() {
  const staff = useStaff();
  const supabase = getSupabaseBrowserClient();
  const [search, setSearch] = useState("");
  const [variants, setVariants] = useState<Variant[] | null>(null);
  const [printing, setPrinting] = useState<{ variant: Variant; copies: number } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const text = search.trim();
      let query = supabase.from("inventory_variants").select("id, color, design, size, stock, barcode, inventory_products!inner(name)");
      query = /^\d{8,}$/.test(text) ? query.eq("barcode", text) : query.ilike("inventory_products.name", `%${text.replace(/[\\%_]/g, "\\$&")}%`);
      const { data, error } = await query.order("product_id").order("color").order("design").order("size").limit(100).returns<Variant[]>();
      if (!active) return;
      if (error) {
        console.error("No se pudieron cargar los códigos de barra.", error);
        setErrorMessage("No se pudieron cargar los códigos. Recarga la página.");
        return;
      }
      setVariants(data);
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isAdmin, search, supabase]);

  if (!isAdmin) return <p>Solo la administración puede cambiar los códigos de barra.</p>;
  return (
    <>
      <h1>Códigos de barra</h1>
      <p className="staff-lead">Cada color, diseño y talla tiene su código. Si el artículo ya trae uno de fábrica, pon el cursor en su casilla, borra el que está, pásalo por el lector y pulsa Guardar.</p>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <label className="staff-field">Buscar por producto o código<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {!variants && !errorMessage && <p>Cargando…</p>}
        {variants?.length === 0 && <p>No hay artículos con esa búsqueda. Solo salen los productos ya completados.</p>}
        <ul className="barcode-list">
          {variants?.map((variant) => (
            <VariantRow key={variant.id} variant={variant} onPrint={(copies) => setPrinting({ variant, copies })}
              onSaved={(barcode) => setVariants((current) => current?.map((item) => item.id === variant.id ? { ...item, barcode } : item) ?? null)} />
          ))}
        </ul>
        {variants?.length === 100 && <p>Se muestran los primeros 100. Escribe el nombre para ver los demás.</p>}
      </section>
      {printing && (
        <PrintJob kind="barcode" onDone={() => setPrinting(null)}>
          {Array.from({ length: printing.copies }, (_, index) => (
            <article className="print-page is-barcode" key={index}><span>{printing.variant.inventory_products.name}</span><span>{optionOf(printing.variant)}</span><Barcode code={printing.variant.barcode} /></article>
          ))}
        </PrintJob>
      )}
    </>
  );
}
