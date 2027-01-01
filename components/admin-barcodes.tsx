"use client";

import { useEffect, useState, type FormEvent } from "react";
import { useStaff } from "@/components/admin-shell";
import { barcodeBars } from "@/components/barcode";
import ItemPhoto from "@/components/item-photo";
import { PrintJob, ProductLabel } from "@/components/print";
import Thumb from "@/components/thumb";
import { useLive } from "@/components/use-live";
import { reportBackground } from "@/lib/background-error";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Variant = { id: string; product_id: string; color: string; design: string; size: string; stock: number; barcode: string; inventory_products: { name: string; inventory_variant_images: { color: string; storage_path: string; sort_order: number }[] } };
const optionOf = (variant: Variant) => [variant.color, variant.design, variant.size].filter(Boolean).join(" · ");
const nameOf = (variant: Variant) => [variant.inventory_products.name, optionOf(variant)].filter(Boolean).join(" · ");
/** Lo que se escoge de una vez: el color con todas sus tallas o, si no tiene color, el diseño. */
const colorOf = (variant: Variant) => variant.color || variant.design || variant.size;
/** Los códigos de fábrica con letras o de otro largo no se imprimen: el artículo ya trae el suyo. */
const canPrint = (variant: Variant) => Boolean(barcodeBars(variant.barcode));
const mostCopies = 500;
const mostVariants = 200;

/** Los artículos de cada producto juntos, con las tallas en orden: 2 antes que 10. */
function groupByProduct(variants: Variant[]) {
  const groups = new Map<string, Variant[]>();
  for (const variant of variants) groups.set(variant.product_id, [...groups.get(variant.product_id) ?? [], variant]);
  for (const group of groups.values()) group.sort((first, second) => first.color.localeCompare(second.color, "es") || first.design.localeCompare(second.design, "es") || first.size.localeCompare(second.size, "es", { numeric: true }));
  return [...groups.values()];
}

/** Escoge o quita varios artículos a la vez. */
function PickButton({ label, variants, picked, onPick }: { label: string; variants: Variant[]; picked: Map<string, Variant>; onPick: (variants: Variant[], on: boolean) => void }) {
  const count = variants.filter(({ id }) => picked.has(id)).length;
  const all = count === variants.length;
  return <button className={`barcode-pick${count > 0 && !all ? " is-some" : ""}`} type="button" aria-pressed={all} onClick={() => onPick(variants, !all)}><i aria-hidden="true">{all ? "✓" : count > 0 ? "–" : ""}</i>{label}<small>{count > 0 && !all ? `${count} de ${variants.length}` : variants.length}</small></button>;
}

function VariantRow({ variant, copies, picked, onCopies, onPick, onSaved, onPrint }: { variant: Variant; copies: string; picked: boolean; onCopies: (copies: string) => void; onPick: (on: boolean) => void; onSaved: (barcode: string) => void; onPrint: () => void }) {
  const supabase = getSupabaseBrowserClient();
  const [barcode, setBarcode] = useState(variant.barcode);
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

  const name = nameOf(variant);
  return (
    <li className={picked ? "is-picked" : undefined}>
      <input type="checkbox" aria-label={`Escoger ${name}`} checked={picked} disabled={!canPrint(variant)} onChange={(event) => onPick(event.target.checked)} />
      <ItemPhoto variantId={variant.id} name={name}>
        <Thumb photos={variant.inventory_products.inventory_variant_images} option={variant} />
        <span><strong>{variant.inventory_products.name}</strong><small>{optionOf(variant)} · {variant.stock} en existencia</small></span>
      </ItemPhoto>
      <form onSubmit={save}>
        <input aria-label={`Código de barra de ${name}`} value={barcode} onChange={(event) => { setBarcode(event.target.value); setMessage(""); }} />
        <button className="staff-button is-light" type="submit" disabled={busy || barcode.trim() === variant.barcode}>Guardar</button>
        {message && <small role="status">{message}</small>}
      </form>
      {canPrint(variant) ? (
        <form onSubmit={(event) => { event.preventDefault(); onPrint(); }}>
          <input required type="number" min={1} max={mostCopies} aria-label={`Etiquetas de ${name}`} value={copies} onChange={(event) => onCopies(event.target.value)} />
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
  /** Sube cuando hay algo nuevo, para volver a pedirlo. */
  const [round, setRound] = useState(0);
  const [printing, setPrinting] = useState<{ variant: Variant; copies: number }[] | null>(null);
  /** Lo escogido se queda aunque se busque otro producto, para imprimirlo todo junto. */
  const [picked, setPicked] = useState(new Map<string, Variant>());
  /** Las cantidades cambiadas a mano; las demás salen de la existencia. */
  const [copies, setCopies] = useState<Record<string, string>>({});
  const [errorMessage, setErrorMessage] = useState("");
  const isAdmin = staff.role === "admin";

  useEffect(() => {
    if (!isAdmin || !supabase) return;
    let active = true;
    const timer = window.setTimeout(async () => {
      const text = search.trim();
      let query = supabase.from("inventory_variants").select("id, product_id, color, design, size, stock, barcode, inventory_products!inner(name, inventory_variant_images(color, storage_path, sort_order))");
      query = /^\d{8,}$/.test(text) ? query.eq("barcode", text) : query.ilike("inventory_products.name", `%${text.replace(/[\\%_]/g, "\\$&")}%`);
      const { data, error } = await query.order("product_id").order("color").order("design").order("size").limit(mostVariants).returns<Variant[]>();
      if (!active) return;
      if (error) {
        reportBackground("No se pudieron cargar los códigos de barra.", error);
        setErrorMessage("No se pudieron cargar los códigos. Recarga la página.");
        return;
      }
      setVariants(data);
    }, 250);
    return () => {
      active = false;
      window.clearTimeout(timer);
    };
  }, [isAdmin, round, search, supabase]);
  useLive(["products"], () => setRound((current) => current + 1), { on: isAdmin, gap: 10 });

  const copiesOf = (variant: Variant) => copies[variant.id] ?? String(Math.min(mostCopies, Math.max(1, variant.stock)));
  const isGood = (value: string) => /^\d+$/.test(value) && Number(value) >= 1 && Number(value) <= mostCopies;
  function pick(chosen: Variant[], on: boolean) {
    setPicked((current) => {
      const next = new Map(current);
      for (const variant of chosen) if (on) next.set(variant.id, variant); else next.delete(variant.id);
      return next;
    });
  }
  function saved(variant: Variant, barcode: string) {
    const changed = { ...variant, barcode };
    setVariants((current) => current?.map((item) => item.id === variant.id ? changed : item) ?? null);
    if (picked.has(variant.id)) pick([changed], canPrint(changed));
  }
  const groups = groupByProduct(variants ?? []);
  const printable = groups.flat().filter(canPrint);
  const chosen = groupByProduct([...picked.values()]).flat();
  const wrong = chosen.find((variant) => !isGood(copiesOf(variant)));
  const labels = chosen.reduce((sum, variant) => sum + (Number(copiesOf(variant)) || 0), 0);
  const products = new Set(chosen.map(({ product_id }) => product_id)).size;

  if (!isAdmin) return <p>Solo la administración puede cambiar los códigos de barra.</p>;
  return (
    <>
      <div className="staff-heading"><div><h1>Códigos de barra</h1><p className="staff-lead">Cada color, diseño y talla tiene su código. Si el artículo ya trae uno de fábrica, pon el cursor en su casilla, borra el que está, pásalo por el lector y pulsa Guardar. Para imprimir varios juntos, escoge el producto, un color o los que quieras.</p></div></div>
      {errorMessage && <p className="staff-card staff-error" role="alert">{errorMessage}</p>}
      <section className="staff-card">
        <label className="staff-field">Buscar por producto o código<input type="search" value={search} onChange={(event) => setSearch(event.target.value)} /></label>
        {!variants && !errorMessage && <p>Cargando…</p>}
        {variants?.length === 0 && <p>No hay artículos con esa búsqueda. Solo salen los productos ya completados.</p>}
        {printable.length > 1 && <div className="barcode-picks"><PickButton label={search.trim() ? "Todo lo que salió" : "Todos los productos"} variants={printable} picked={picked} onPick={pick} /></div>}
        {groups.map((group) => {
          const usable = group.filter(canPrint);
          const colors = [...new Set(usable.map(colorOf))];
          return (
            <section className="barcode-group" key={group[0].product_id} aria-label={group[0].inventory_products.name}>
              {usable.length > 1 && (
                <div className="barcode-picks">
                  <PickButton label="Todo el producto" variants={usable} picked={picked} onPick={pick} />
                  {colors.length > 1 && colors.map((color) => <PickButton key={color} label={color} variants={usable.filter((variant) => colorOf(variant) === color)} picked={picked} onPick={pick} />)}
                </div>
              )}
              <ul className="barcode-list">
                {group.map((variant) => (
                  <VariantRow key={variant.id} variant={variant} copies={copiesOf(variant)} picked={picked.has(variant.id)}
                    onCopies={(value) => setCopies((current) => ({ ...current, [variant.id]: value }))} onPick={(on) => pick([variant], on)}
                    onPrint={() => setPrinting([{ variant, copies: Number(copiesOf(variant)) }])} onSaved={(barcode) => saved(variant, barcode)} />
                ))}
              </ul>
            </section>
          );
        })}
        {variants?.length === mostVariants && <p>Se muestran los primeros {mostVariants}. Escribe el nombre para ver los demás.</p>}
      </section>
      {chosen.length > 0 && (
        <div className="barcode-bar" role="region" aria-label="Etiquetas escogidas">
          <p role="status"><strong>{labels} {labels === 1 ? "etiqueta" : "etiquetas"}</strong><small>{wrong ? `Revisa la cantidad de ${nameOf(wrong)}: de 1 a ${mostCopies}.` : `${chosen.length} ${chosen.length === 1 ? "código" : "códigos"} de ${products} ${products === 1 ? "producto" : "productos"}`}</small></p>
          <button type="button" onClick={() => setPicked(new Map())}>Quitar todo</button>
          <button className="is-main" type="button" disabled={Boolean(wrong)} onClick={() => setPrinting(chosen.map((variant) => ({ variant, copies: Number(copiesOf(variant)) })))}>Imprimir escogidos</button>
        </div>
      )}
      {printing && (
        <PrintJob kind="barcode" onDone={() => setPrinting(null)}>
          {printing.flatMap(({ variant, copies: count }) => Array.from({ length: count }, (_, index) => (
            <ProductLabel key={`${variant.id}-${index}`} name={variant.inventory_products.name} option={optionOf(variant)} code={variant.barcode} />
          )))}
        </PrintJob>
      )}
    </>
  );
}
