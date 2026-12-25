"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useMemo, useState, type FormEvent } from "react";
import type { Category } from "@/app/data/products";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type InventoryVariant = { color: string; design: string; size: string; stock: number };
type ProductPhoto = { color: string; url: string; sort_order: number };
type WholesaleTier = { min_quantity: number; price: number };
type InventoryProduct = {
  id: string;
  name: string;
  description: string;
  category: Category;
  retail_price: number;
  cost_price: number | null;
  is_listed: boolean;
  inventory_variants: InventoryVariant[];
  inventory_wholesale_tiers: WholesaleTier[];
  photos: ProductPhoto[];
};
type AdminProductsProps = { signInLink: ReactNode };

type PageStatus = "loading" | "unauthenticated" | "forbidden" | "ready" | "unavailable";

const categories: Category[] = ["Hogar", "Tecnología", "Moda", "Accesorios"];
const wholesaleBreaks = [1, 3, 6, 12] as const;
const maxPhotosPerColor = 8;
const maxPhotoSize = 8 * 1024 * 1024;

function parseOptions(value: string) {
  return [...new Set(value.split(",").map((item) => item.trim()).filter(Boolean))];
}

function variantKey(color: string, design: string, size: string) {
  return `${color.toLocaleLowerCase("es")}\u0000${design.toLocaleLowerCase("es")}\u0000${size.toLocaleLowerCase("es")}`;
}

function colorFolder(color: string) {
  return color.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "general";
}

function photoExtension(file: File) {
  const extensions: Record<string, string> = {
    "image/jpeg": "jpg",
    "image/png": "png",
    "image/webp": "webp",
    "image/avif": "avif",
  };
  return extensions[file.type];
}

function formatPrice(price: number) {
  return new Intl.NumberFormat("es-DO", {
    style: "currency",
    currency: "DOP",
    maximumFractionDigits: 2,
  }).format(price);
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function AdminProducts({ signInLink }: AdminProductsProps) {
  const supabase = getSupabaseBrowserClient();
  const [status, setStatus] = useState<PageStatus>("loading");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [inventory, setInventory] = useState<InventoryProduct[]>([]);
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [category, setCategory] = useState<Category>("Moda");
  const [costPrice, setCostPrice] = useState("");
  const [retailPrice, setRetailPrice] = useState("");
  const [colors, setColors] = useState("");
  const [designs, setDesigns] = useState("");
  const [sizes, setSizes] = useState("");
  const [photosByColor, setPhotosByColor] = useState<Record<string, File[]>>({});
  const [stockByVariant, setStockByVariant] = useState<Record<string, string>>({});
  const [tierPrices, setTierPrices] = useState(["", "", "", ""]);
  const [isListed, setIsListed] = useState(false);
  const colorOptions = useMemo(() => parseOptions(colors), [colors]);
  const designOptions = useMemo(() => parseOptions(designs), [designs]);
  const sizeOptions = useMemo(() => parseOptions(sizes), [sizes]);
  const photoColorOptions = colorOptions.length > 0 ? colorOptions : [""];
  const variants = useMemo(() => {
    const colorValues = colorOptions.length > 0 ? colorOptions : [""];
    const designValues = designOptions.length > 0 ? designOptions : [""];
    const sizeValues = sizeOptions.length > 0 ? sizeOptions : [""];
    return colorValues.flatMap((color) =>
      designValues.flatMap((design) =>
        sizeValues.map((size) => ({ color, design, size, key: variantKey(color, design, size) })),
      ),
    );
  }, [colorOptions, designOptions, sizeOptions]);

  useEffect(() => {
    let active = true;
    async function loadAccess() {
      if (!supabase) {
        if (active) setStatus("unavailable");
        return;
      }
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        console.error("No se pudo recuperar la sesión del inventario.", error);
        if (active) setStatus("unavailable");
        return;
      }
      if (!data.session) {
        if (active) setStatus("unauthenticated");
        return;
      }
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", data.session.user.id)
        .maybeSingle();
      if (profileError) {
        console.error("No se pudo comprobar el acceso al inventario.", profileError);
        if (active) setStatus("unavailable");
        return;
      }
      if (profile?.role !== "admin") {
        if (active) setStatus("forbidden");
        return;
      }

      if (!active) return;
      setStatus("ready");
      const response = await fetch("/api/inventory/products", {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok || !isRecord(result) || !Array.isArray(result.products)) {
        console.error("No se pudo cargar el inventario.", result);
        if (active) setErrorMessage(
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "No se pudo cargar el inventario.",
        );
        return;
      }
      if (active) setInventory(result.products as InventoryProduct[]);
    }

    void loadAccess();
    return () => { active = false; };
  }, [supabase]);

  async function registerProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || status !== "ready") return;
    const cost = Number(costPrice);
    const salePrice = Number(retailPrice);
    if (!Number.isFinite(cost) || cost <= 0) {
      setErrorMessage("El costo del artículo es obligatorio y debe ser mayor que cero.");
      return;
    }
    if (!Number.isFinite(salePrice) || salePrice < cost) {
      setErrorMessage("El precio de venta debe ser igual o mayor que el costo.");
      return;
    }
    if (variants.length > 250) {
      setErrorMessage("Hay demasiadas combinaciones. Reduce los colores, diseños o tallas.");
      return;
    }
    if (isListed && photoColorOptions.some((color) => (photosByColor[color] ?? []).length === 0)) {
      setErrorMessage("Añade al menos una foto para cada color antes de publicar el producto.");
      return;
    }
    if (photoColorOptions.reduce((total, color) => total + (photosByColor[color] ?? []).length, 0) > 50) {
      setErrorMessage("Puedes subir hasta 50 fotos por producto.");
      return;
    }
    if (tierPrices.some((price) => !Number.isFinite(Number(price)) || Number(price) < cost)) {
      setErrorMessage("Cada precio por mayor debe ser igual o mayor que el costo.");
      return;
    }

    setBusy(true);
    setErrorMessage("");
    setNotice("");
    const uploadedPaths: string[] = [];
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        setStatus("unauthenticated");
        setErrorMessage("La sesión expiró. Inicia sesión de nuevo.");
        return;
      }

      const productId = crypto.randomUUID();
      const imageRows: { color: string; storagePath: string; sortOrder: number }[] = [];
      for (const color of photoColorOptions) {
        const files = photosByColor[color] ?? [];
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          const extension = photoExtension(file);
          if (!extension || file.size > maxPhotoSize) {
            if (uploadedPaths.length > 0) {
              const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
              if (cleanupError) console.error("No se pudieron limpiar las fotos incompletas.", cleanupError);
            }
            setErrorMessage("Usa fotos JPG, PNG, WebP o AVIF de hasta 8 MB cada una.");
            return;
          }
          const storagePath = `${productId}/${colorFolder(color)}/${crypto.randomUUID()}.${extension}`;
          const { error: uploadError } = await supabase.storage
            .from("product-images")
            .upload(storagePath, file, { contentType: file.type, upsert: false });
          if (uploadError) {
            console.error("No se pudo subir una foto del producto.", {
              statusCode: uploadError.statusCode,
              message: uploadError.message,
            });
            if (uploadedPaths.length > 0) {
              const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
              if (cleanupError) console.error("No se pudieron limpiar las fotos incompletas.", cleanupError);
            }
            setErrorMessage("No se pudieron subir las fotos. Revisa que la migración de fotos esté aplicada e inténtalo otra vez.");
            return;
          }
          uploadedPaths.push(storagePath);
          imageRows.push({ color, storagePath, sortOrder: index });
        }
      }

      const response = await fetch("/api/inventory/products", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          product: {
            id: productId,
            name,
            description,
            category,
            costPrice: cost,
            retailPrice: salePrice,
            isListed,
          },
          variants: variants.map(({ color, design, size, key }) => ({
            color,
            design,
            size,
            stock: Number(stockByVariant[key] ?? "0"),
          })),
          tiers: wholesaleBreaks.map((minQuantity, index) => ({
            minQuantity,
            price: Number(tierPrices[index]),
          })),
          images: imageRows,
        }),
      });
      const result: unknown = await response.json().catch(() => null);
      if (!response.ok) {
        if (uploadedPaths.length > 0) {
          const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
          if (cleanupError) console.error("No se pudieron limpiar las fotos del producto rechazado.", cleanupError);
        }
        setErrorMessage(
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "No se pudo guardar el producto.",
        );
        return;
      }

      setName("");
      setDescription("");
      setCategory("Moda");
      setCostPrice("");
      setRetailPrice("");
      setColors("");
      setDesigns("");
      setSizes("");
      setPhotosByColor({});
      setStockByVariant({});
      setTierPrices(["", "", "", ""]);
      setIsListed(false);
      setNotice("Producto registrado correctamente.");
      const refreshed = await fetch("/api/inventory/products", {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      });
      const refreshedData: unknown = await refreshed.json().catch(() => null);
      if (refreshed.ok && isRecord(refreshedData) && Array.isArray(refreshedData.products)) {
        setInventory(refreshedData.products as InventoryProduct[]);
      } else {
        console.error("El producto se guardó, pero no se pudo actualizar la lista.", refreshedData);
        setErrorMessage("El producto se guardó, pero no se pudo actualizar la lista. Recarga la página.");
      }
    } catch (error) {
      console.error("Falló el registro del producto.", error);
      if (uploadedPaths.length > 0) {
        const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
        if (cleanupError) console.error("No se pudieron limpiar las fotos del producto fallido.", cleanupError);
      }
      setErrorMessage("No se pudo guardar el producto. Inténtalo otra vez.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="inventory-page">
      <header className="inventory-header">
        <Link className="inventory-back" href="/">← Volver a la tienda</Link>
        <span className="eyebrow">WINKEL · USO INTERNO</span>
        <h1>Productos e inventario</h1>
        <p>Organiza productos, fotos, variantes y precios desde un solo lugar.</p>
      </header>

      {status === "loading" && <p className="inventory-state">Verificando acceso…</p>}
      {status === "unavailable" && <p className="inventory-state inventory-error">No se pudo verificar el acceso. Revisa la conexión con Supabase e inténtalo de nuevo.</p>}
      {status === "unauthenticated" && (
        <div className="inventory-state">
          <strong>Inicia sesión para continuar.</strong>
          <p>Vuelve a la tienda, abre tu cuenta e inicia sesión con una cuenta de administradora.</p>
          {signInLink}
        </div>
      )}
      {status === "forbidden" && (
        <div className="inventory-state inventory-error">
          <strong>Esta cuenta todavía no tiene acceso de administradora.</strong>
          <p>Inicia sesión con la cuenta correcta. Si ya es tu cuenta de administradora, pide que le asignen el rol admin en Supabase.</p>
        </div>
      )}

      {status === "ready" && (
        <div className="inventory-layout">
          <form className="inventory-card inventory-form" onSubmit={registerProduct}>
            <div className="inventory-section-heading">
              <div><span className="eyebrow">NUEVO ARTÍCULO</span><h2>Registrar producto</h2></div>
            </div>
            <label>Nombre del producto<input required minLength={2} maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej.: Tenis Nike Air" /></label>
            <label>Descripción<textarea maxLength={1000} rows={2} value={description} onChange={(event) => setDescription(event.target.value)} placeholder="Detalles que quieres mostrar en la tienda" /></label>
            <label>Categoría<select value={category} onChange={(event) => setCategory(event.target.value as Category)}>{categories.map((item) => <option key={item}>{item}</option>)}</select></label>
            <div className="inventory-field-row">
              <label>Costo del artículo (DOP)<input required type="number" min="0.01" step="0.01" value={costPrice} onChange={(event) => setCostPrice(event.target.value)} placeholder="0.00" /></label>
              <label>Precio de venta (DOP)<input required type="number" min="0.01" step="0.01" value={retailPrice} onChange={(event) => setRetailPrice(event.target.value)} placeholder="Debe ser igual o mayor que el costo" /></label>
            </div>
            <p className="inventory-price-hint">El precio de venta y los precios por mayor no pueden ser menores que el costo.</p>

            <fieldset className="inventory-fieldset">
              <legend>Opciones y existencias</legend>
              <p>Separa las opciones con comas. Cada combinación tendrá sus propias existencias; las fotos se comparten entre las tallas del mismo color.</p>
              <div className="inventory-field-row inventory-variant-fields">
                <label>Colores<input value={colors} onChange={(event) => setColors(event.target.value)} placeholder="Negro, Blanco, Rojo" /></label>
                <label>Diseños (opcional)<input value={designs} onChange={(event) => setDesigns(event.target.value)} placeholder="Liso, Floral" /></label>
                <label>Tallas (opcional)<input value={sizes} onChange={(event) => setSizes(event.target.value)} placeholder="S, M, L o 36, 37, 38" /></label>
              </div>
              <div className="inventory-photo-groups">
                {photoColorOptions.map((color) => (
                  <label className="inventory-photo-group" key={color || "general"}>
                    <span>Fotos {color ? `del color ${color}` : "del producto"} <small>(hasta {maxPhotosPerColor})</small></span>
                    <input
                      type="file"
                      accept="image/jpeg,image/png,image/webp,image/avif"
                      multiple
                      onChange={(event) => {
                        const files = Array.from(event.currentTarget.files ?? []);
                        event.currentTarget.value = "";
                        if (files.length > maxPhotosPerColor) {
                          setErrorMessage(`Puedes elegir hasta ${maxPhotosPerColor} fotos por color.`);
                          return;
                        }
                        if (files.some((file) => !photoExtension(file) || file.size > maxPhotoSize)) {
                          setErrorMessage("Usa fotos JPG, PNG, WebP o AVIF de hasta 8 MB cada una.");
                          return;
                        }
                        setErrorMessage("");
                        setPhotosByColor((current) => ({ ...current, [color]: files }));
                      }}
                    />
                    <small>{(photosByColor[color] ?? []).length > 0
                      ? `${photosByColor[color].length} foto(s): ${(photosByColor[color] ?? []).map((file) => file.name).join(", ")}`
                      : "Selecciona varias fotos para esta variante."}</small>
                  </label>
                ))}
              </div>
              <div className="inventory-stock-list">
                {variants.map(({ color, design, size, key }) => (
                  <label className="inventory-stock-row" key={key}>
                    <span>{[color, design, size].filter(Boolean).join(" · ") || "General"}</span>
                    <span>Unidades</span>
                    <input
                      aria-label={`Existencias ${[color, size].filter(Boolean).join(" ") || "general"}`}
                      type="number"
                      min="0"
                      step="1"
                      value={stockByVariant[key] ?? "0"}
                      onChange={(event) => setStockByVariant((current) => ({ ...current, [key]: event.target.value }))}
                    />
                  </label>
                ))}
              </div>
            </fieldset>

            <fieldset className="inventory-fieldset">
              <legend>Precios al por mayor (DOP)</legend>
              <p>Cada precio se aplica desde esa cantidad hasta el próximo tramo.</p>
              <div className="inventory-tier-grid">
                {wholesaleBreaks.map((quantity, index) => (
                  <label key={quantity}>Desde {quantity} {quantity === 1 ? "unidad" : "unidades"}
                    <input
                      required
                      type="number"
                      min="0.01"
                      step="0.01"
                      value={tierPrices[index]}
                      onChange={(event) => setTierPrices((current) => current.map((price, itemIndex) => itemIndex === index ? event.target.value : price))}
                      placeholder="Precio por unidad"
                    />
                  </label>
                ))}
              </div>
            </fieldset>

            <label className="inventory-publish">
              <input type="checkbox" checked={isListed} onChange={(event) => setIsListed(event.target.checked)} />
              <span><strong>Publicar en la tienda web</strong><small>Si no se marca, quedará solo en el inventario físico.</small></span>
            </label>
            {errorMessage && <p className="inventory-message inventory-error" role="alert">{errorMessage}</p>}
            {notice && <p className="inventory-message inventory-success" role="status">{notice}</p>}
            <button className="inventory-submit" type="submit" disabled={busy}>
              {busy ? "Guardando…" : "Registrar producto"}
            </button>
          </form>

          <section className="inventory-card inventory-list">
            <div className="inventory-section-heading">
              <div><span className="eyebrow">CONTROL DE TIENDA</span><h2>Inventario registrado</h2></div>
              <strong>{inventory.length}</strong>
            </div>
            {inventory.length === 0 ? (
              <p className="inventory-empty">Todavía no hay productos registrados.</p>
            ) : (
              <div className="inventory-product-list">
                {inventory.map((product) => {
                  const totalStock = product.inventory_variants.reduce((total, variant) => total + variant.stock, 0);
                  return (
                    <article className="inventory-product" key={product.id}>
                      <div className="inventory-product-heading">
                        <div>
                          <h3>{product.name}</h3>
                          <span>{product.category} · Venta {formatPrice(Number(product.retail_price))}</span>
                          <span>{product.cost_price === null ? "Costo pendiente" : `Costo ${formatPrice(Number(product.cost_price))}`}</span>
                        </div>
                        <span className={product.is_listed ? "inventory-badge is-published" : "inventory-badge"}>{product.is_listed ? "En la web" : "Solo tienda"}</span>
                      </div>
                      <div className="inventory-product-foot">
                        <span>{totalStock} unidades · {product.inventory_variants.length} variantes</span>
                        <span>Existencias: {product.inventory_variants.map((variant) => `${[variant.color, variant.design, variant.size].filter(Boolean).join(" ") || "General"} (${variant.stock})`).join(" · ")}</span>
                        <span>{product.photos.length} fotos · {new Set(product.photos.map((photo) => photo.color)).size} variante(s) con fotos</span>
                        <span>Mayorista: {product.inventory_wholesale_tiers.map((tier) => `${tier.min_quantity}+ ${formatPrice(Number(tier.price))}`).join(" · ")}</span>
                      </div>
                    </article>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      )}
    </main>
  );
}
