"use client";

import Link from "next/link";
import type { ReactNode } from "react";
import { useEffect, useState, type FormEvent } from "react";
import type { Category } from "@/app/data/products";
import { useStaff } from "@/components/admin-shell";
import { isSingleColor } from "@/components/color-circle";
import ProductAiFields, { aiFieldsProblem, emptyAiFields, type AiFieldsValue } from "@/components/product-ai-fields";
import ProductOptions, { emptyOptions, optionsProblem, photoExtension, photoGroupsOf, variantsOf, type ProductOptionsValue } from "@/components/product-options";
import ProductEditor from "@/components/product-editor";
import { useLive } from "@/components/use-live";
import { overpriceProblem } from "@/lib/price-safety";
import ProductPrices, { keepStrangePrice, noPrices, pricesProblem, savedPrices } from "@/components/product-prices";
import SearchPicker from "@/components/search-picker";
import { reportBackground } from "@/lib/background-error";
import { fetchRetry } from "@/lib/fetch-retry";
import { newId } from "@/lib/new-id";
import { colorSamples } from "@/lib/colors";
import DesignSeasons, { designSeasons, type DesignSeason } from "@/components/design-seasons";
import SeasonPanel from "@/components/season-panel";
import { hasSeason, isSeason, seasons, type Season } from "@/lib/seasons";
import { genders, isGender, type Gender } from "@/lib/store-sections";
import { colorFolder, productColor } from "@/lib/photo";
import PhotoWarningDialog from "@/components/photo-warning";
import { acceptPhotos, isAccepted, photoWarning, type PhotoWarning } from "@/lib/repeated-photos";
import { catalogScreen, keep, recall } from "@/lib/panel-memory";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

type InventoryVariant = { id: string; color: string; design: string; size: string; stock: number; season?: Season | null };
type ProductPhoto = { color: string; url: string; sort_order: number };
type WholesaleTier = { min_quantity: number; price: number };
type InventoryProduct = {
  id: string;
  name: string;
  description: string;
  category: Category | null;
  gender: Gender | null;
  season?: Season | null;
  /** No sale en la aplicación de Google Play; en la página web, sí. */
  app_blocked?: boolean;
  retail_price: number | null;
  needs_data: boolean;
  cost_price: number | null;
  supplier: string | null;
  supplier_id?: string | null;
  offer_price?: number | null;
  is_listed: boolean;
  /** Se pidió mostrarlo; sale cuando tenga precio. */
  web_wanted: boolean;
  inventory_variants: InventoryVariant[];
  inventory_wholesale_tiers: WholesaleTier[];
  photos: ProductPhoto[];
};
type Supplier = { id: string; name: string };
type AdminProductsProps = { signInLink: ReactNode };

type PageStatus = "loading" | "unauthenticated" | "forbidden" | "ready" | "unavailable";

const listSize = 40;
function formatPrice(price: number) {
  return new Intl.NumberFormat("es-DO", {
    style: "currency",
    currency: "DOP",
    maximumFractionDigits: 2,
  }).format(price);
}

const plain = (text: string) => text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase();
/** Igual que product_name_key en la base de datos, que es quien decide. */
const nameKey = (text: string) => plain(text).trim().replace(/\s+/g, " ");

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

export default function AdminProducts({ signInLink }: AdminProductsProps) {
  const supabase = getSupabaseBrowserClient();
  const staff = useStaff();
  const [status, setStatus] = useState<PageStatus>(() => recall(staff.id, catalogScreen) ? "ready" : "loading");
  const [notice, setNotice] = useState("");
  const [errorMessage, setErrorMessage] = useState("");
  const [busy, setBusy] = useState(false);
  const [inventory, setInventory] = useState(() => recall<InventoryProduct[]>(staff.id, catalogScreen) ?? []);
  useEffect(() => { if (inventory.length > 0) keep(staff.id, catalogScreen, inventory); }, [inventory, staff.id]);
  const [completing, setCompleting] = useState<InventoryProduct | null>(null);
  const [editing, setEditing] = useState<InventoryProduct | null>(null);
  const [deleting, setDeleting] = useState<InventoryProduct | null>(null);
  const [deleteError, setDeleteError] = useState("");
  const [listNotice, setListNotice] = useState("");
  const [search, setSearch] = useState("");
  const [onlyIncomplete, setOnlyIncomplete] = useState(false);
  const [limit, setLimit] = useState(listSize);
  const [name, setName] = useState("");
  const [aiFields, setAiFields] = useState<AiFieldsValue>(emptyAiFields);
  const [formNumber, setFormNumber] = useState(0);
  const [suppliers, setSuppliers] = useState(() => recall<Supplier[]>(staff.id, "suplidores") ?? []);
  const [supplierId, setSupplierId] = useState("");
  const [costPrice, setCostPrice] = useState("");
  const [prices, setPrices] = useState(() => savedPrices(null));
  const [showOnWeb, setShowOnWeb] = useState(false);
  const [appBlocked, setAppBlocked] = useState(false);
  const [missingPart, setMissingPart] = useState("");
  const [gender, setGender] = useState<Gender | "">("");
  const [season, setSeason] = useState<Season | "">("");
  const [chosenDesigns, setChosenDesigns] = useState<Record<string, Season | null>>({});
  const [hiddenSeasons, setHiddenSeasons] = useState(() => recall<Season[]>(staff.id, "temporadas") ?? []);
  useEffect(() => keep(staff.id, "temporadas", hiddenSeasons), [hiddenSeasons, staff.id]);
  const [onlySeason, setOnlySeason] = useState<Season | null>(null);
  const [onlyWithoutPrice, setOnlyWithoutPrice] = useState(false);
  const [onlyBlocked, setOnlyBlocked] = useState(false);
  const [options, setOptions] = useState<ProductOptionsValue>(emptyOptions);
  const [warning, setWarning] = useState<PhotoWarning | null>(null);
  const [checkingPhotos, setCheckingPhotos] = useState(false);
  /** Sube cada vez que se acepta una foto repetida, para mirar si queda otra. */
  const [answers, setAnswers] = useState(0);
  const completingId = completing?.id ?? "";

  // Al elegir una foto que ya tiene otro producto se avisa enseguida, sin esperar a guardar.
  useEffect(() => {
    let active = true;
    const files = [...Object.values(options.photos).flat(), ...options.unplaced];
    if (!supabase || files.length === 0) {
      setWarning(null);
      setCheckingPhotos(false);
      return;
    }
    setCheckingPhotos(true);
    const timer = window.setTimeout(() => void supabase.auth.getSession()
      .then(({ data }) => data.session ? photoWarning(files, completingId, data.session.access_token, true) : null)
      .then((found) => { if (active) setWarning(found); })
      // Al guardar se comprueba otra vez.
      .catch((error: unknown) => console.warn("No se pudo comprobar si las fotos están en otro producto.", error))
      .finally(() => { if (active) setCheckingPhotos(false); }), 300);
    return () => { active = false; window.clearTimeout(timer); };
  }, [answers, completingId, options.photos, options.unplaced, supabase]);

  useEffect(() => {
    let active = true;
    async function loadAccess() {
      if (!supabase) {
        if (active) setStatus("unavailable");
        return;
      }
      const { data, error } = await supabase.auth.getSession();
      if (error) {
        reportBackground("No se pudo recuperar la sesión del inventario.", error);
        if (active) setStatus("unavailable");
        return;
      }
      if (!data.session) {
        if (active) setStatus("unauthenticated");
        return;
      }
      // Las tres a la vez: en fila, la lista tardaba más del doble en salir. Al que no es administrador, la base de datos no le entrega nada.
      const productsLoading = fetch("/api/inventory/products", {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      });
      productsLoading.catch(() => {});
      const suppliersLoading = supabase.from("suppliers").select("id, name").eq("is_active", true).order("name").then((answer) => answer);
      const { data: profile, error: profileError } = await supabase
        .from("profiles")
        .select("role")
        .eq("id", data.session.user.id)
        .maybeSingle();
      if (profileError) {
        reportBackground("No se pudo comprobar el acceso al inventario.", profileError);
        if (active) setStatus("unavailable");
        return;
      }
      if (profile?.role !== "admin") {
        if (active) setStatus("forbidden");
        return;
      }

      if (!active) return;
      setStatus("ready");
      const { data: supplierRows, error: suppliersError } = await suppliersLoading;
      if (!active) return;
      if (suppliersError) {
        reportBackground("No se pudieron cargar los suplidores.", suppliersError);
        setErrorMessage("No se pudieron cargar los suplidores. Recarga la página.");
      } else {
        setSuppliers(supplierRows);
        keep(staff.id, "suplidores", supplierRows);
      }
      const response = await productsLoading.catch(() => null);
      const result: unknown = await response?.json().catch(() => null);
      if (!response?.ok || !isRecord(result) || !Array.isArray(result.products)) {
        reportBackground("No se pudo cargar el inventario.", result);
        if (active) setErrorMessage(
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "No se pudo cargar el inventario.",
        );
        return;
      }
      if (active) {
        setInventory(result.products as InventoryProduct[]);
        setHiddenSeasons((result.hiddenSeasons ?? []) as Season[]);
      }
    }

    void loadAccess();
    return () => { active = false; };
  }, [staff.id, supabase]);

  // Con un producto abierto no: al guardarlo la lista se pone al día sola.
  useLive(["products"], reload, { on: status === "ready" && !busy && !editing && !completing, gap: 20 });

  function openForm(product: InventoryProduct | null) {
    setCompleting(product);
    setName(product?.name ?? "");
    setAiFields(emptyAiFields);
    setFormNumber((current) => current + 1);
    setSupplierId("");
    setCostPrice(product?.cost_price == null ? "" : String(Number(product.cost_price)));
    setPrices(savedPrices(product));
    setOptions(emptyOptions);
    setShowOnWeb(false);
    setAppBlocked(product?.app_blocked ?? false);
    setGender(product?.gender ?? "");
    setSeason(product?.season ?? "");
    setChosenDesigns({});
    setNotice("");
    setErrorMessage("");
  }

  /** Cada parte obligatoria del formulario; en rojo si es la que falta. */
  const part = (place: string) => ({ "data-part": place, "data-missing": missingPart === place ? errorMessage : undefined, className: `form-part${missingPart === place ? " is-missing" : ""}` });

  async function savePrices(productId: string) {
    const save = () => supabase!.rpc("admin_set_product_prices", { p_product: productId, p_retail: Number(prices.retail), p_prices: prices.wholesale.map(Number) });
    let { error } = await save();
    // Sin código es un tropiezo de la conexión: repetirlo deja los mismos precios.
    if (error && !error.code) ({ error } = await save());
    if (error) console.error("No se pudieron guardar los precios del producto.", error);
    return !error;
  }

  /** Los diseños que se están registrando, con la temporada que se les eligió. */
  const newDesigns: DesignSeason[] = designSeasons(variantsOf(options)).map((item) => ({ ...item, season: chosenDesigns[item.value] ?? null }));
  async function saveDesigns(productId: string) {
    const chosen = newDesigns.filter((item) => item.season);
    if (chosen.length === 0) return true;
    const save = () => supabase!.rpc("admin_set_design_seasons", { p_product: productId, p_seasons: chosen });
    let { error } = await save();
    if (error && !error.code) ({ error } = await save());
    if (error) console.error("No se pudo guardar la temporada de los diseños.", error);
    return !error;
  }

  /** Otro producto con el mismo nombre; el que se está completando puede conservar el suyo. */
  const twin = name.trim() && (!completing || nameKey(completing.name) !== nameKey(name)) ? inventory.find((product) => product.id !== completing?.id && nameKey(product.name) === nameKey(name)) : undefined;
  const repeated = twin ? `Ya hay un producto llamado «${twin.name}»${twin.needs_data ? ", por completar" : ""}. ${twin.needs_data ? "Complétalo desde la lista" : "Edítalo desde la lista"} o ponle otro nombre.` : "";

  // El buscador por foto solo dice cuál es: el nombre y la foto salen de la lista. Si ya no está, no hay de qué avisar.
  const lookAlike = warning && !warning.twin.same ? inventory.find((product) => product.id === warning.twin.product) : undefined;
  const shownWarning = warning && (warning.twin.same ? warning : lookAlike && { ...warning, twin: { ...warning.twin, name: lookAlike.name, url: lookAlike.photos[0]?.url } });

  /** Si un producto ya guardado usa estas fotos. Sin poder saberlo (null), no se borran: sobrar no hace daño, faltar sí. */
  async function photosInUse(paths: string[]): Promise<boolean | null> {
    const { data, error } = await supabase!.from("inventory_variant_images").select("id").in("storage_path", paths).limit(1);
    if (error) reportBackground("No se pudo comprobar si las fotos ya están en uso.", error);
    return error ? null : data.length > 0;
  }

  async function registerProduct(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (!supabase || status !== "ready") return;
    const form = event.currentTarget;
    /** Dice qué falta y lleva hasta allí, marcado en rojo. */
    const missing = (message: string, place: string) => {
      setErrorMessage(message);
      setMissingPart(place);
      const part = form.querySelector(`[data-part="${place}"]`);
      part?.scrollIntoView({ block: "center", behavior: "smooth" });
      part?.querySelector<HTMLElement>("input, select, textarea, button")?.focus({ preventScroll: true });
    };
    setMissingPart("");
    if (name.trim().length < 2) return missing("Escribe el nombre del producto.", "nombre");
    if (repeated) return missing(repeated, "nombre");
    if (!supplierId) return missing("Elige el suplidor del producto.", "suplidor");
    const cost = Number(costPrice);
    if (!Number.isFinite(cost) || cost <= 0) return missing("Escribe el costo del artículo. Debe ser mayor que cero.", "costo");
    const priced = !noPrices(prices) && JSON.stringify(prices) !== JSON.stringify(savedPrices(completing));
    const priceProblem = priced && pricesProblem(prices, cost);
    if (priceProblem) return missing(priceProblem, "precios");
    const problem = optionsProblem(options);
    if (problem) return missing(problem, "opciones");
    if (checkingPhotos) return missing("Un momento: estamos mirando si esas fotos ya están registradas.", "opciones");
    const pendingReview = aiFieldsProblem(aiFields);
    if (pendingReview) return missing(pendingReview, "descripcion");
    if (!gender) return missing("Elige para quién es: mujer, hombre, unisex o sin género.", "genero");
    const strange = overpriceProblem(Number(prices.retail), Number(prices.wholesale[0]), cost);
    if (strange && !await keepStrangePrice(strange)) return;

    setBusy(true);
    setErrorMessage("");
    setNotice("");
    const uploadedPaths: string[] = [];
    const acceptedPaths: string[] = [];
    const sent: File[] = [];
    try {
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        setStatus("unauthenticated");
        setErrorMessage("La sesión expiró. Inicia sesión de nuevo.");
        return;
      }

      const productId = completing?.id ?? newId();
      const imageRows: { color: string; storagePath: string; sortOrder: number }[] = [];
      for (const color of photoGroupsOf(options)) {
        const files = options.photos[color];
        for (let index = 0; index < files.length; index += 1) {
          const file = files[index];
          const extension = photoExtension(file);
          let swatch = "";
          if (index === 0 && options.kinds?.includes("color") && isSingleColor(color)) {
            try {
              swatch = (await productColor(file, colorSamples[color])).replace("#", "-");
            } catch (colorError) {
              console.warn("No se pudo leer el color de la foto; se usará el del nombre.", colorError);
            }
          }
          const storagePath = `${productId}/${colorFolder(color)}/${newId()}${swatch}.${extension}`;
          // Un archivo que se movió o se borró después de elegirlo no se puede leer.
          const content = await file.arrayBuffer().catch(() => null);
          if (!content) {
            if (uploadedPaths.length > 0) await supabase.storage.from("product-images").remove(uploadedPaths);
            setErrorMessage(`La foto «${file.name}» ya no está en tu equipo o cambió de lugar. Quítala y súbela otra vez.`);
            return;
          }
          const upload = () => supabase.storage.from("product-images").upload(storagePath, new Blob([content], { type: file.type }), { contentType: file.type, upsert: false });
          let { error: uploadError } = await upload();
          // Sin respuesta: un tropiezo de la conexión. Se prueba una vez más.
          if (uploadError && !uploadError.statusCode) {
            await new Promise((next) => window.setTimeout(next, 1500));
            ({ error: uploadError } = await upload());
            if (uploadError && String(uploadError.statusCode) === "409") uploadError = null;
          }
          if (uploadError) {
            console.error("No se pudo subir una foto del producto.", {
              statusCode: uploadError.statusCode,
              message: uploadError.message,
            });
            if (uploadedPaths.length > 0) {
              const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
              if (cleanupError) console.error("No se pudieron limpiar las fotos incompletas.", cleanupError);
            }
            setErrorMessage(`No se pudieron subir las fotos (${uploadError.message}). Inténtalo otra vez.`);
            return;
          }
          uploadedPaths.push(storagePath);
          sent.push(file);
          if (isAccepted(file)) acceptedPaths.push(storagePath);
          imageRows.push({ color, storagePath, sortOrder: index });
        }
      }

      // Si se corta la conexión quizá sí se guardó: se mira antes de repetir, para no duplicar ni borrar sus fotos.
      const isSaved = async () => await photosInUse(uploadedPaths) === true;
      const response = await fetchRetry("/api/inventory/products", {
        method: "POST",
        headers: {
          "Content-Type": "application/json",
          Authorization: `Bearer ${data.session.access_token}`,
        },
        body: JSON.stringify({
          product: {
            id: productId,
            name,
            description: aiFields.description,
            category: aiFields.category,
            supplierId,
            costPrice: cost,
            showOnWeb,
            appBlocked,
            gender,
            season,
          },
          variants: variantsOf(options),
          images: imageRows,
          accepted: acceptedPaths,
        }),
      }, isSaved);
      const result: unknown = await response?.json().catch(() => null);
      // Una respuesta de error no siempre quiere decir que no se guardó: puede haberse cortado después de guardarlo.
      const inUse = response && !response.ok ? await photosInUse(uploadedPaths) : null;
      const alreadySaved = response === null || inUse === true;
      if (response && !response.ok && !alreadySaved) {
        if (inUse === false) {
          const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
          if (cleanupError) console.error("No se pudieron limpiar las fotos del producto rechazado.", cleanupError);
        }
        // Otra persona registró esa foto mientras tanto: también se pregunta.
        if (isRecord(result) && isRecord(result.repeated)) {
          const { index, product, name: owner, color, url } = result.repeated as { index: number; product: string; name: string; color: string; url: string };
          setWarning({ twin: { product, name: owner, color, url, same: true }, files: [sent[index]] });
          setErrorMessage("Responde la advertencia de la foto y vuelve a registrar el producto.");
          return;
        }
        setErrorMessage(
          isRecord(result) && typeof result.error === "string"
            ? result.error
            : "No se pudo guardar el producto.",
        );
        return;
      }

      // Ya está guardado: desde aquí nada borra sus fotos.
      uploadedPaths.length = 0;
      // Los precios se guardan después: hace falta que el producto ya exista.
      const pricesFailed = priced && !await savePrices(productId);
      const designsFailed = !season && !await saveDesigns(productId);
      const hasPrice = priced ? !pricesFailed : completing?.retail_price != null;
      openForm(null);
      const webNotice = !showOnWeb
        ? "No sale en la página web."
        : alreadySaved ? "La conexión se cortó un momento: revisa en la lista que esté puesto para la página web."
        : isRecord(result) && result.hidden
        ? "No se pudo mostrar en la web: inténtalo desde la lista de productos."
        : season && hiddenSeasons.includes(season) ? "Saldrá en la página web cuando enciendas su temporada."
        : hasPrice ? "Ya sale en la página web." : "Saldrá en la página web cuando le pongas los precios.";
      setNotice(`${completing ? "Producto completado" : "Producto registrado"} correctamente. ${webNotice}${priced && !pricesFailed ? " Los precios de venta quedaron guardados." : ""} Las cantidades se ponen en Mercancía → Registrar compra.`);
      if (isRecord(result) && result.notBlocked) setErrorMessage("El producto se guardó, pero no se pudo bloquear en la aplicación, y por eso no se publicó. Bloquéalo desde la lista y después muéstralo en la web.");
      if (designsFailed) setErrorMessage("El producto se guardó, pero no la temporada de sus diseños. Ponla desde la lista, en «Editar».");
      if (pricesFailed) setErrorMessage("El producto se guardó, pero sus precios no. Ponlos en Lista de precios.");
      const refreshed = await fetch("/api/inventory/products", {
        headers: { Authorization: `Bearer ${data.session.access_token}` },
        cache: "no-store",
      }).catch(() => null);
      const refreshedData: unknown = await refreshed?.json().catch(() => null);
      if (refreshed?.ok && isRecord(refreshedData) && Array.isArray(refreshedData.products)) {
        setInventory(refreshedData.products as InventoryProduct[]);
      } else {
        console.error("El producto se guardó, pero no se pudo actualizar la lista.", refreshedData);
        setErrorMessage("El producto se guardó, pero no se pudo actualizar la lista. Recarga la página.");
      }
    } catch (error) {
      console.error("Falló el registro del producto.", error);
      if (uploadedPaths.length > 0 && await photosInUse(uploadedPaths) === false) {
        const { error: cleanupError } = await supabase.storage.from("product-images").remove(uploadedPaths);
        if (cleanupError) console.error("No se pudieron limpiar las fotos del producto fallido.", cleanupError);
      }
      setErrorMessage(`No se pudo guardar el producto: ${error instanceof Error ? error.message.replace(/\.$/, "") : "error desconocido"}. No se perdió nada de lo que escribiste.`);
    } finally {
      setBusy(false);
    }
  }

  async function reload() {
    if (!supabase) return null;
    const { data } = await supabase.auth.getSession();
    const response = await fetch("/api/inventory/products", { headers: { Authorization: `Bearer ${data.session?.access_token ?? ""}` }, cache: "no-store" }).catch(() => null);
    const result: unknown = await response?.json().catch(() => null);
    if (!response?.ok || !isRecord(result) || !Array.isArray(result.products)) return null;
    const products = result.products as InventoryProduct[];
    setInventory(products);
    setHiddenSeasons((result.hiddenSeasons ?? []) as Season[]);
    return products;
  }

  async function edited(product: InventoryProduct) {
    const updated = await reload();
    setListNotice(updated ? `Se guardaron los cambios de ${product.name}.` : "Se guardó. Recarga la página para verlo en la lista.");
    setEditing(null);
  }

  async function deleteProduct(product: InventoryProduct) {
    if (!supabase || busy) return;
    setBusy(true);
    setDeleteError("");
    const { data, error } = await supabase.rpc("admin_delete_product", { p_product: product.id });
    setBusy(false);
    if (error) {
      console.error("No se pudo eliminar el producto.", error);
      return setDeleteError(error.message === "PRODUCT_HAS_HISTORY" ? "Este producto ya tuvo existencias, compras o pedidos: hace falta para las facturas y los reportes. Puedes quitarlo de la web."
        : error.message === "PRODUCT_IN_PROMOTION" ? "Este producto está en una oferta. Quítalo de la oferta y vuelve a intentarlo."
        : error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261228170000_edit_product.sql." : "No se pudo eliminar. Inténtalo otra vez.");
    }
    const paths = data as string[];
    if (paths.length > 0) {
      const { error: photosError } = await supabase.storage.from("product-images").remove(paths);
      if (photosError) console.error("El producto se eliminó, pero no sus fotos.", photosError);
    }
    setInventory((current) => current.filter((item) => item.id !== product.id));
    if (completing?.id === product.id) openForm(null);
    setDeleting(null);
    setListNotice(`${product.name} se eliminó.`);
  }
  const deleteButton = (product: InventoryProduct) => product.inventory_variants.every((variant) => variant.stock === 0)
    && <button className="staff-button is-danger" type="button" disabled={busy} aria-label={`Eliminar ${product.name}`} onClick={() => { setListNotice(""); setDeleteError(""); setDeleting(product); }}>Eliminar</button>;

  async function changeGender(product: InventoryProduct, value: Gender) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_product_gender", { p_product: product.id, p_gender: value });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar el género.", error);
      setErrorMessage("No se pudo guardar el género. Inténtalo otra vez.");
      return;
    }
    setInventory((current) => current.map((item) => item.id === product.id ? { ...item, gender: value } : item));
  }

  async function changeSeason(product: InventoryProduct, value: Season | null) {
    if (!supabase) return;
    setBusy(true);
    setErrorMessage("");
    const { data, error } = await supabase.rpc("admin_set_product_season", { p_product: product.id, p_season: value });
    setBusy(false);
    if (error) {
      console.error("No se pudo guardar la temporada.", error);
      setErrorMessage("No se pudo guardar la temporada. Inténtalo otra vez.");
      return;
    }
    setInventory((current) => current.map((item) => item.id === product.id ? { ...item, season: value, is_listed: data === true } : item));
  }
  const seasonOff = (product: InventoryProduct) => Boolean(product.season && hiddenSeasons.includes(product.season));

  async function changeBlocked(product: InventoryProduct) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_product_app_blocked", { p_product: product.id, p_blocked: !product.app_blocked });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar el bloqueo en la aplicación.", error);
      setErrorMessage(error.code === "PGRST202" ? "Falta un paso: ejecuta en Supabase el archivo 20261231040000_app_blocked.sql." : "No se pudo cambiar. Inténtalo otra vez.");
      return;
    }
    setInventory((current) => current.map((item) => item.id === product.id ? { ...item, app_blocked: !product.app_blocked } : item));
    setNotice(product.app_blocked ? `${product.name} vuelve a salir en la aplicación.` : `${product.name} ya no sale en la aplicación. En la página web sigue igual.`);
  }

  async function changeListed(product: InventoryProduct) {
    if (!supabase) return;
    setBusy(true);
    setNotice("");
    setErrorMessage("");
    const { error } = await supabase.rpc("admin_set_product_listed", { p_product: product.id, p_listed: !product.web_wanted });
    setBusy(false);
    if (error) {
      console.error("No se pudo cambiar la publicación del producto.", error);
      setErrorMessage("No se pudo cambiar la publicación. Revisa que el producto esté completo y tenga fotos.");
      return;
    }
    setInventory((current) => current.map((item) => item.id === product.id ? { ...item, web_wanted: !product.web_wanted, is_listed: !product.web_wanted && product.retail_price !== null && !seasonOff(product) } : item));
    setNotice(product.web_wanted ? `${product.name} no sale en la web.` : product.retail_price === null ? `${product.name} saldrá en la web cuando le pongas los precios.` : seasonOff(product) ? `${product.name} saldrá en la web cuando enciendas su temporada.` : `${product.name} ya sale en la web.`);
  }

  const query = plain(search.trim());
  const visible = inventory.filter((product) => (!onlyIncomplete || product.needs_data) && (!onlyWithoutPrice || !product.retail_price || product.inventory_wholesale_tiers.length === 0) && (!onlySeason || hasSeason(product, onlySeason)) && (!onlyBlocked || product.app_blocked) && plain(product.name).includes(query));

  return (
    <div className="inventory-page">
      <header className="staff-heading"><div><h1>Productos e inventario</h1><p className="staff-lead">Organiza productos, fotos, variantes y precios desde un solo lugar.</p></div></header>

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

      {shownWarning && !busy && (
        <PhotoWarningDialog
          warning={shownWarning}
          onAccept={() => { acceptPhotos(shownWarning.files); setWarning(null); setErrorMessage(""); setAnswers(answers + 1); }}
          onReject={() => {
            const kept = (files: File[]) => files.filter((file) => !shownWarning.files.includes(file));
            setWarning(null);
            setErrorMessage("");
            setOptions((current) => ({ ...current, photos: Object.fromEntries(Object.entries(current.photos).map(([group, files]) => [group, kept(files)])), unplaced: kept(current.unplaced) }));
          }}
        />
      )}

      {status === "ready" && (
        <div className="inventory-layout">
          <form data-trabajo className="inventory-card inventory-form" noValidate onSubmit={registerProduct}>
            <div className="inventory-section-heading">
              <div><span className="eyebrow">{completing ? "POR COMPLETAR" : "NUEVO ARTÍCULO"}</span><h2>{completing ? "Completar producto" : "Registrar producto"}</h2></div>
              {completing && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => openForm(null)}>Cancelar</button>}
            </div>
            <p className="inventory-price-hint">Todo es obligatorio, menos los precios de venta: el producto no se guarda si falta algo.</p>
            <div {...part("nombre")}><label>Nombre del producto (obligatorio)<input required minLength={2} maxLength={160} value={name} onChange={(event) => setName(event.target.value)} placeholder="Ej.: Tenis Nike Air" /></label>{repeated && missingPart !== "nombre" && <p className="inventory-message inventory-error" role="alert">{repeated}</p>}</div>
            <div {...part("suplidor")}><SearchPicker name="Suplidor" label="Suplidor (obligatorio)" options={suppliers} placeholder="Escribe para buscar el suplidor" empty="No hay ningún suplidor con ese nombre." value={supplierId} onChange={setSupplierId} /></div>
            <p className="inventory-price-hint">¿No está en la lista? Agrégalo en <Link href="/admin/suplidores">Suplidores</Link>.</p>
            <div className="inventory-field-row">
              <div {...part("costo")}><label>Costo del artículo en DOP (obligatorio)<input required type="number" min="0.01" step="0.01" value={costPrice} onChange={(event) => setCostPrice(event.target.value)} placeholder="0.00" /></label></div>
            </div>
            <div {...part("precios")}><fieldset className="inventory-fieldset">
              <legend>Precios de venta en DOP</legend>
              <ProductPrices value={prices} cost={Number(costPrice)} onChange={setPrices} />
              <p>Cada precio al por mayor es el de una unidad, según cuántas compre el cliente. Si todavía no los sabes, déjalos vacíos y los pones después.</p>
            </fieldset></div>

            <p className="inventory-price-hint">Las cantidades se ponen en <Link href="/admin/compras">Registrar compra</Link>.</p>

            <div {...part("opciones")}><ProductOptions value={options} onChange={setOptions} onError={setErrorMessage} />{checkingPhotos && <p className="inventory-price-hint" role="status">Mirando si ya está registrado…</p>}</div>
            <div {...part("descripcion")}><ProductAiFields key={formNumber} photoGroups={[...photoGroupsOf(options).map((group) => options.photos[group] ?? []), options.unplaced]} value={aiFields} onChange={setAiFields} /></div>

            <div {...part("genero")}><fieldset className="inventory-fieldset product-options">
              <legend>¿Para quién es? (obligatorio)</legend>
              <div className="option-choices">
                {genders.map((item) => <button key={item.value} type="button" aria-pressed={gender === item.value} onClick={() => setGender(item.value)}>{item.name}</button>)}
              </div>
              <p>{gender === "women" ? "Sale en el menú Mujer." : gender === "men" ? "Sale en el menú Hombre." : gender === "unisex" ? "Sale en Mujer y también en Hombre." : gender === "none" ? "No sale en Mujer ni en Hombre, solo en su categoría." : "Elige una opción."}</p>
            </fieldset></div>

            <fieldset className="inventory-fieldset product-options">
              <legend>¿Es un artículo de temporada?</legend>
              <div className="option-choices">
                <button type="button" aria-pressed={!season} onClick={() => setSeason("")}>No</button>
                {seasons.map((item) => <button key={item.value} type="button" aria-pressed={season === item.value} onClick={() => setSeason(item.value)}>{item.name}</button>)}
              </div>
              {!season && <DesignSeasons value={newDesigns} hidden={hiddenSeasons} onChange={(next) => setChosenDesigns(Object.fromEntries(next.map((item) => [item.value, item.season])))} />}
              <p>{!season ? "Sale todo el año." : hiddenSeasons.includes(season) ? "Esa temporada está apagada ahora: saldrá en la web cuando la enciendas." : "Podrás quitarlo de la web junto con toda su temporada."}</p>
            </fieldset>

            <fieldset className="inventory-fieldset product-options">
              <legend>¿Mostrar en la página web?</legend>
              <div className="option-choices">
                <button type="button" aria-pressed={!showOnWeb} onClick={() => setShowOnWeb(false)}>No mostrar</button>
                <button type="button" aria-pressed={showOnWeb} onClick={() => setShowOnWeb(true)}>Sí, mostrar</button>
              </div>
              <p>{!showOnWeb
                ? "Solo se vende en la tienda. Los clientes no lo verán en la página web."
                : !noPrices(prices) ? "Los clientes lo verán en la página web al guardarlo." : "Los clientes lo verán en la página web cuando le pongas los precios."}</p>
            </fieldset>

            <fieldset className="inventory-fieldset product-options">
              <legend>¿Bloquearlo en la aplicación?</legend>
              <div className="option-choices">
                <button type="button" aria-pressed={!appBlocked} onClick={() => setAppBlocked(false)}>No</button>
                <button type="button" aria-pressed={appBlocked} onClick={() => setAppBlocked(true)}>Sí, bloquearlo</button>
              </div>
              <p>{appBlocked ? "Nadie lo verá en la aplicación. En la página web y en la tienda se vende igual." : "Bloquéalo si Google Play no lo permite, como los artículos para adultos."}</p>
            </fieldset>

            {errorMessage && <p className="inventory-message inventory-error" role="alert">{errorMessage}</p>}
            {notice && <p className="inventory-message inventory-success" role="status">{notice}</p>}
            <button className="inventory-submit" type="submit" disabled={busy}>
              {busy ? "Guardando…" : completing ? "Guardar producto completo" : "Registrar producto"}
            </button>
          </form>

          <section className="inventory-card inventory-list">
            <div className="inventory-section-heading">
              <div><span className="eyebrow">CONTROL DE TIENDA</span><h2>Inventario registrado</h2></div>
              <strong>{visible.length}</strong>
            </div>
            <SeasonPanel products={inventory} hidden={hiddenSeasons} showing={onlySeason} onShow={(value) => { setOnlySeason(value); setLimit(listSize); }} onChanged={async () => { if (!await reload()) setErrorMessage("Se guardó. Recarga la página para verlo."); }} />
            <label className="staff-field">Buscar producto<input type="search" value={search} onChange={(event) => { setSearch(event.target.value); setLimit(listSize); }} /></label>
            <label className="staff-check"><input type="checkbox" checked={onlyIncomplete} onChange={(event) => { setOnlyIncomplete(event.target.checked); setLimit(listSize); }} />Solo por completar</label>
            <label className="staff-check"><input type="checkbox" checked={onlyWithoutPrice} onChange={(event) => { setOnlyWithoutPrice(event.target.checked); setLimit(listSize); }} />Solo los que les falta el precio</label>
            <label className="staff-check"><input type="checkbox" checked={onlyBlocked} onChange={(event) => { setOnlyBlocked(event.target.checked); setLimit(listSize); }} />Solo los bloqueados en la aplicación</label>
            {listNotice && <p className="inventory-message inventory-success" role="status">{listNotice}</p>}
            {visible.length === 0 ? (
              <p className="inventory-empty">{inventory.length === 0 ? "Todavía no hay productos registrados." : "No hay productos con esa búsqueda."}</p>
            ) : (
              <div className="inventory-product-list">
                {visible.slice(0, limit).map((product) => {
                  if (product.needs_data) return (
                    <article className="inventory-product" key={product.id}>
                      <div className="inventory-product-heading">
                        <div><h3>{product.name}</h3><span>{product.cost_price === null ? "Falta costo, suplidor, colores, tallas y fotos" : `Costo ${formatPrice(Number(product.cost_price))} · Falta suplidor, colores, tallas y fotos`}</span></div>
                        <span className="staff-pill">Por completar</span>
                      </div>
                      <div className="inventory-product-buttons"><button className="staff-button is-light" type="button" disabled={busy} aria-label={`Completar ${product.name}`} onClick={() => { openForm(product); window.scrollTo({ top: 0, behavior: "smooth" }); }}>Completar</button>{deleteButton(product)}</div>
                    </article>
                  );
                  const totalStock = product.inventory_variants.reduce((total, variant) => total + variant.stock, 0);
                  return (
                    <article className="inventory-product" key={product.id}>
                      <div className="inventory-product-heading">
                        <div>
                          <h3>{product.name}</h3>
                          <span>{product.category} · {product.retail_price === null ? "Sin precio" : `Venta ${formatPrice(Number(product.retail_price))}`}</span>
                          <span>{product.cost_price === null ? "Costo pendiente" : `Costo ${formatPrice(Number(product.cost_price))}`}</span>
                          <span>Suplidor: {product.supplier ?? "pendiente"}</span>
                          {product.inventory_variants.some((variant) => variant.season) && <span>De temporada → {seasons.filter(({ value }) => product.inventory_variants.some((variant) => variant.season === value)).map(({ value, name: seasonName }) => `${seasonName}${hiddenSeasons.includes(value) ? " (apagada)" : ""}: ${[...new Set(product.inventory_variants.filter((variant) => variant.season === value).map((variant) => variant.design || variant.color))].join(", ")}`).join(" · ")}</span>}
                          {product.app_blocked && <span><strong className="staff-pill is-out">🚫 No sale en la aplicación</strong></span>}
                        </div>
                        <span className={product.is_listed ? "inventory-badge is-published" : "inventory-badge"}>{product.is_listed ? "En la web" : product.web_wanted ? (product.retail_price === null ? "Web: falta precio" : seasonOff(product) ? "Oculto: temporada apagada" : "Oculto: 1 mes agotado") : "No sale en la web"}</span>
                      </div>
                      <div className="inventory-product-foot">
                        <span>{totalStock} unidades · {product.inventory_variants.length} variantes</span>
                        <span>Existencias: {product.inventory_variants.map((variant) => `${[variant.color, variant.design, variant.size].filter(Boolean).join(" ") || "General"} (${variant.stock})`).join(" · ")}</span>
                        <span>{product.photos.length} fotos · {new Set(product.photos.map((photo) => photo.color)).size} variante(s) con fotos</span>
                        <span>Al por mayor: {product.inventory_wholesale_tiers.length === 0 ? "sin precio" : product.inventory_wholesale_tiers.map((tier) => `${tier.min_quantity}+ ${formatPrice(Number(tier.price))}`).join(" · ")}</span>
                      </div>
                      <div className="inventory-product-buttons">
                        <button className="staff-button" type="button" disabled={busy} aria-label={`Editar ${product.name}`} onClick={() => { setListNotice(""); setEditing(product); }}>Editar</button>
                        <label className={`product-gender${product.gender ? "" : " is-missing"}`}>Género
                          <select value={product.gender ?? ""} disabled={busy} aria-label={`Género de ${product.name}`} onChange={(event) => { if (isGender(event.target.value)) void changeGender(product, event.target.value); }}>
                            <option value="" disabled>Sin marcar</option>
                            {genders.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
                          </select>
                        </label>
                        <label className="product-gender">Temporada
                          <select value={product.season ?? ""} disabled={busy} aria-label={`Temporada de ${product.name}`} onChange={(event) => void changeSeason(product, isSeason(event.target.value) ? event.target.value : null)}>
                            <option value="">Ninguna</option>
                            {seasons.map((item) => <option key={item.value} value={item.value}>{item.name}</option>)}
                          </select>
                        </label>
                        {product.retail_price === null && <Link className="staff-button is-light" href="/admin/precios">Poner precios</Link>}
                        {product.photos.length > 0 && <button className="staff-button is-light" type="button" disabled={busy} onClick={() => void changeListed(product)}>{product.web_wanted ? "Quitar de la web" : "Mostrar en la web"}</button>}
                        <button className="staff-button is-light" type="button" disabled={busy} aria-label={`${product.app_blocked ? "Desbloquear" : "Bloquear"} ${product.name} en la aplicación`} onClick={() => void changeBlocked(product)}>{product.app_blocked ? "Desbloquear en la aplicación" : "🚫 Bloquear en la aplicación"}</button>
                        {deleteButton(product)}
                      </div>
                    </article>
                  );
                })}
                {visible.length > limit && <button className="staff-button is-light" type="button" onClick={() => setLimit((current) => current + listSize)}>Ver más</button>}
              </div>
            )}
          </section>
          {deleting && (
            <div className="staff-dialog">
              <div role="dialog" aria-modal="true" aria-labelledby="delete-product-title">
                <h2 id="delete-product-title">¿Eliminar {deleting.name}?</h2>
                <p>Se borra para siempre{deleting.photos?.length ? ", con sus fotos" : ""}. Solo se puede si nunca tuvo existencias, compras ni pedidos.</p>
                {deleteError && <p className="staff-error" role="alert">{deleteError}</p>}
                <div className="staff-form-buttons"><button className="staff-button is-danger" type="button" disabled={busy} onClick={() => void deleteProduct(deleting)}>{busy ? "Eliminando…" : "Sí, eliminar"}</button><button className="staff-button is-light" type="button" disabled={busy} autoFocus onClick={() => setDeleting(null)}>Volver</button></div>
              </div>
            </div>
          )}
          {editing && <ProductEditor key={editing.id} product={editing} suppliers={suppliers} hiddenSeasons={hiddenSeasons} onClose={() => setEditing(null)} onSaved={() => edited(editing)} onPhotosSaved={reload} />}
        </div>
      )}
    </div>
  );
}
