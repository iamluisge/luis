"use client";

import { useState, type FormEvent } from "react";
import { departments } from "@/app/data/products";
import DesignSeasons, { designSeasons } from "@/components/design-seasons";
import MissingPhotos, { type SavedPhoto } from "@/components/missing-photos";
import PhotoEditor from "@/components/photo-editor";
import PhotoRedo from "@/components/photo-redo";
import ProductPrices, { belowCost, keepStrangePrice, priceTooHigh, priceText, pricesProblem, savedPrices } from "@/components/product-prices";
import SearchPicker from "@/components/search-picker";
import VariantEditor, { type EditableVariant } from "@/components/variant-editor";
import { seasons, type Season } from "@/lib/seasons";
import { genders, isGender } from "@/lib/store-sections";
import { overpriceProblem, profitProblem } from "@/lib/price-safety";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type Editable = {
  id: string;
  name: string;
  description: string;
  category: string | null;
  gender: string | null;
  season?: Season | null;
  app_blocked?: boolean;
  cost_price: number | null;
  supplier: string | null;
  supplier_id?: string | null;
  retail_price: number | null;
  offer_price?: number | null;
  wholesale_offer_price?: number | null;
  inventory_variants: (EditableVariant & { season?: Season | null })[];
  inventory_wholesale_tiers: { min_quantity: number; price: number }[];
  photos: SavedPhoto[];
};
type PhotosOf = { id: string; photos: SavedPhoto[] };
type Kind = "color" | "design" | "size";

const kinds: { kind: Kind; title: string }[] = [{ kind: "color", title: "Colores" }, { kind: "design", title: "Diseños" }, { kind: "size", title: "Tallas" }];
const problems: Record<string, string> = {
  PRICE_BELOW_COST: belowCost,
  PRICE_TOO_HIGH: priceTooHigh,
  DUPLICATE_NAME: "Ya hay otro producto con ese nombre. Ponle uno distinto.",
  INVALID_PRICES: "Revisa los precios: mientras más compra el cliente, más barato le sale, y ninguno al por mayor puede ser más alto que el de al detalle.",
  SUPPLIER_REQUIRED: "Ese suplidor ya no está activo. Elige otro.",
  INVALID_NAME: "Revisa los nombres de los colores, diseños y tallas.",
  PRODUCT_NOT_FOUND: "Ese producto ya no existe. Recarga la página.",
};

/** Corrige un producto ya registrado. Solo se manda lo que cambió. */
export default function ProductEditor({ product, suppliers, hiddenSeasons, onClose, onSaved, onPhotosSaved }: {
  product: Editable;
  suppliers: { id: string; name: string }[];
  hiddenSeasons: Season[];
  onClose: () => void;
  onSaved: () => Promise<void>;
  /** Trae otra vez los productos; null si no se pudo. */
  onPhotosSaved: () => Promise<PhotosOf[] | null>;
}) {
  const [name, setName] = useState(product.name);
  const [description, setDescription] = useState(product.description);
  const [category, setCategory] = useState(product.category ?? "");
  const [gender, setGender] = useState(product.gender ?? "");
  const [season, setSeason] = useState<string>(product.season ?? "");
  const [designs, setDesigns] = useState(() => designSeasons(product.inventory_variants));
  const [appBlocked, setAppBlocked] = useState(product.app_blocked ?? false);
  const [cost, setCost] = useState(priceText(product.cost_price));
  const [supplierId, setSupplierId] = useState(product.supplier_id ?? "");
  const [prices, setPrices] = useState(() => savedPrices(product));
  /** Los nombres nuevos, por el nombre que tenían: «color:Rojo». */
  const [names, setNames] = useState<Record<string, string>>({});
  const [editingVariants, setEditingVariants] = useState(false);
  const [photos, setPhotos] = useState(product.photos);
  const [photoStep, setPhotoStep] = useState<"" | "editing" | "redo" | "saved">("");
  const [busy, setBusy] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const options = kinds.map(({ kind, title }) => ({ kind, title, values: [...new Set(product.inventory_variants.map((variant) => variant[kind]).filter(Boolean))] })).filter(({ values }) => values.length > 0);
  const known = departments.some((department) => department.categories.some((item) => item === product.category));

  async function photosSaved() {
    const updated = (await onPhotosSaved())?.find((item) => item.id === product.id);
    // Sin la lista nueva no se puede seguir: guardar otra vez las fotos partiría de las viejas.
    if (!updated) return onSaved();
    setPhotos(updated.photos);
    setPhotoStep("saved");
  }

  async function save(event: FormEvent) {
    event.preventDefault();
    const supabase = getSupabaseBrowserClient();
    if (!supabase || busy) return;
    const changes: Record<string, unknown> = {};
    if (name.trim() !== product.name) {
      if (name.trim().length < 2) return setErrorMessage("Escribe el nombre del producto.");
      changes.name = name.trim();
    }
    if (description.trim() !== product.description.trim()) changes.description = description.trim();
    if (category !== (product.category ?? "")) changes.category = category;
    if (gender !== (product.gender ?? "")) changes.gender = gender;
    const costChanged = cost !== priceText(product.cost_price);
    if (costChanged) {
      if (!(Number(cost) > 0)) return setErrorMessage("El costo debe ser mayor que cero.");
      changes.costPrice = Number(cost);
    }
    if (supplierId && supplierId !== (product.supplier_id ?? "")) {
      if (!(Number(cost) > 0)) return setErrorMessage("Escribe también el costo.");
      changes.supplierId = supplierId;
    }
    const { retail, wholesale } = prices;
    if (JSON.stringify(prices) !== JSON.stringify(savedPrices(product))) {
      const problem = pricesProblem(prices, Number(cost));
      if (problem) return setErrorMessage(problem);
      if (product.offer_price != null && Number(product.offer_price) >= Number(retail)) return setErrorMessage("Está en oferta: el precio al detalle debe ser mayor que el de la oferta. Quita antes la oferta en Ofertas.");
      if (product.wholesale_offer_price != null && Number(product.wholesale_offer_price) >= Number(wholesale[0])) return setErrorMessage("Está en oferta al por mayor: el precio 1 debe ser mayor que el de la oferta. Quita antes la oferta en Ofertas.");
      changes.retail = Number(retail);
      changes.prices = wholesale.map(Number);
    }
    const tooLow = costChanged && profitProblem([retail, ...wholesale].map(Number), Number(cost));
    if (tooLow) return setErrorMessage(tooLow);
    const renames: { kind: Kind; from: string; to: string }[] = [];
    for (const { kind, title, values } of options) {
      const next = values.map((value) => (names[`${kind}:${value}`] ?? value).trim());
      if (next.some((value) => !value)) return setErrorMessage(`No dejes vacío ningún nombre en ${title}.`);
      if (new Set(next.map((value) => value.toLowerCase())).size < next.length) return setErrorMessage(`En ${title} hay dos con el mismo nombre. Cada uno debe ser distinto.`);
      values.forEach((value, index) => { if (next[index] !== value) renames.push({ kind, from: value, to: next[index] }); });
    }
    if (renames.length > 0) changes.renames = renames;
    const seasonChanged = season !== (product.season ?? "");
    const savedDesigns = designSeasons(product.inventory_variants);
    const designsChanged = designs.filter((item, index) => item.season !== savedDesigns[index].season);
    const blockedChanged = appBlocked !== (product.app_blocked ?? false);
    if (Object.keys(changes).length === 0 && !seasonChanged && designsChanged.length === 0 && !blockedChanged) return onClose();

    const strange = (costChanged || changes.prices !== undefined) && overpriceProblem(Number(retail), Number(wholesale[0]), Number(cost));
    setErrorMessage("");
    if (strange && !await keepStrangePrice(strange)) return;
    setBusy(true);
    if (blockedChanged) {
      const { error } = await supabase.rpc("admin_set_product_app_blocked", { p_product: product.id, p_blocked: appBlocked });
      if (error) {
        console.error("No se pudo cambiar el bloqueo en la aplicación.", error);
        setBusy(false);
        return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261231040000_app_blocked.sql." : "No se pudo cambiar el bloqueo en la aplicación. No se perdió nada: inténtalo otra vez.");
      }
    }
    if (seasonChanged) {
      const { error } = await supabase.rpc("admin_set_product_season", { p_product: product.id, p_season: season || null });
      if (error) {
        console.error("No se pudo guardar la temporada.", error);
        setBusy(false);
        return setErrorMessage("No se pudo guardar la temporada. No se perdió nada: inténtalo otra vez.");
      }
    }
    // Antes de cambiar los nombres: cada diseño se busca por el que tiene ahora.
    if (designsChanged.length > 0) {
      const { error } = await supabase.rpc("admin_set_design_seasons", { p_product: product.id, p_seasons: designsChanged });
      if (error) {
        console.error("No se pudo guardar la temporada de los diseños.", error);
        setBusy(false);
        return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20270101080000_design_seasons.sql." : "No se pudo guardar la temporada de los diseños. No se perdió nada: inténtalo otra vez.");
      }
    }
    const { error } = Object.keys(changes).length > 0 ? await supabase.rpc("admin_update_product", { p_product: product.id, p_changes: changes }) : { error: null };
    if (error) {
      console.error("No se pudo editar el producto.", error);
      setBusy(false);
      return setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228170000_edit_product.sql." : problems[error.message] ?? "No se pudo guardar. No se perdió nada: inténtalo otra vez.");
    }
    await onSaved();
  }

  if (editingVariants) return <VariantEditor product={product} onClose={() => setEditingVariants(false)} onSaved={onSaved} />;
  // Lo que ya se escribió en este formulario no se pierde al ir a las fotos.
  if (photoStep === "editing") return <PhotoEditor product={product} photos={photos} onClose={() => setPhotoStep("")} onSaved={() => void photosSaved()} />;
  if (photoStep === "redo") return <PhotoRedo product={product} photos={photos} onClose={() => setPhotoStep("")} onSaved={onSaved} />;
  return (
    <div className="staff-dialog">
      <form data-trabajo className="product-editor" role="dialog" aria-modal="true" aria-labelledby="edit-product-title" noValidate onSubmit={(event) => void save(event)}>
        <h2 id="edit-product-title">Editar producto</h2>
        <MissingPhotos photos={photos} />
        <button className="photo-strip" type="button" onClick={() => setPhotoStep("editing")}>
          {/* eslint-disable-next-line @next/next/no-img-element */}
          {photos.slice(0, 4).map((photo) => <img key={photo.url} src={photo.url} alt="" />)}
          <span>📷 Cambiar las fotos</span>
        </button>
        <button className="staff-button is-light" type="button" onClick={() => setPhotoStep("redo")}>🗑️ Borrar todas las fotos y subirlas de nuevo</button>
        {photoStep === "saved" && <p role="status">✓ Las fotos quedaron guardadas.</p>}
        <label className="staff-field">Nombre<input maxLength={160} value={name} onChange={(event) => setName(event.target.value)} /></label>
        <div className="product-editor-row">
          <label className="staff-field">Costo (RD$)<input type="number" inputMode="decimal" min="0.01" step="0.01" value={cost} onChange={(event) => setCost(event.target.value)} /></label>
          <SearchPicker name="Suplidor" label={product.supplier && !supplierId ? `Suplidor (ahora: ${product.supplier})` : "Suplidor"} options={suppliers} placeholder="Escribe para buscar el suplidor" empty="No hay ningún suplidor con ese nombre." value={supplierId} onChange={setSupplierId} />
        </div>
        <fieldset>
          <legend>Precios de venta (RD$)</legend>
          <ProductPrices value={prices} cost={Number(cost)} onChange={setPrices} />
        </fieldset>
        <div className="product-editor-row">
          <label className="staff-field">Categoría<select value={category} onChange={(event) => setCategory(event.target.value)}>
            {!known && <option value={product.category ?? ""}>{product.category ?? "Elige la categoría"}</option>}
            {departments.map((department) => <optgroup key={department.name} label={department.name}>{department.categories.map((item) => <option key={item}>{item}</option>)}</optgroup>)}
          </select></label>
          <label className="staff-field">Género<select value={gender} onChange={(event) => { if (isGender(event.target.value)) setGender(event.target.value); }}>
            <option value="" disabled>Sin marcar</option>
            {genders.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
          </select></label>
          <label className="staff-field">Artículo de temporada<select value={season} onChange={(event) => setSeason(event.target.value)}>
            <option value="">No es de temporada</option>
            {seasons.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
          </select></label>
        </div>
        {!season && <DesignSeasons value={designs} photos={Object.fromEntries(designs.map(({ value }) => [value, photos.find((photo) => photo.color === value)?.url]))} hidden={hiddenSeasons} onChange={setDesigns} />}
        <label className="staff-field">¿Sale en la aplicación?<select value={appBlocked ? "no" : "si"} onChange={(event) => setAppBlocked(event.target.value === "no")}>
          <option value="si">Sí, sale en la aplicación</option>
          <option value="no">🚫 No, bloqueado en la aplicación (en la página web sí sale)</option>
        </select></label>
        {options.map(({ kind, title, values }) => (
          <fieldset key={kind}>
            <legend>{title}</legend>
            <div className="product-editor-row">{values.map((value) => <label className="staff-field" key={value}><span className="visually-hidden">Nombre de {value}</span><input maxLength={60} value={names[`${kind}:${value}`] ?? value} onChange={(event) => setNames((current) => ({ ...current, [`${kind}:${value}`]: event.target.value }))} /></label>)}</div>
          </fieldset>
        ))}
        <button className="staff-button is-light" type="button" onClick={() => setEditingVariants(true)}>Agregar tallas, colores o cambiar cantidades</button>
        <label className="staff-field">Descripción<textarea rows={5} value={description} onChange={(event) => setDescription(event.target.value)} /></label>
        <p>El costo nuevo cuenta para las próximas ventas.</p>
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        <div className="staff-form-buttons"><button className="staff-button" type="submit" disabled={busy}>{busy ? "Guardando…" : "Guardar cambios"}</button><button className="staff-button is-light" type="button" disabled={busy} onClick={onClose}>Cancelar</button></div>
      </form>
    </div>
  );
}
