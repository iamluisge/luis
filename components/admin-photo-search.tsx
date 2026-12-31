"use client";

import Image from "next/image";
import Link from "next/link";
import { useRef, useState } from "react";
import { useStaff } from "@/components/admin-shell";
import PhotoLookup, { type PhotoMatches } from "@/components/photo-lookup";
import { reportBackground } from "@/lib/background-error";
import { offerColumns, offerNames, offerOf, type OfferKind, type WholesaleOffers } from "@/lib/offers";
import { money } from "@/lib/orders";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";
import { wholesaleMinimum } from "@/lib/use-customer-prices";

type Found = {
  id: string; name: string; description: string | null; retail_price: number | null; needs_data: boolean; is_listed: boolean;
  offer_price: number | null; offer_kind: OfferKind; offer_starts_at: string | null; offer_ends_at: string | null;
  inventory_variants: { id: string; color: string; design: string; size: string; stock: number }[];
  inventory_variant_images: { color: string; storage_path: string; sort_order: number }[];
};
/** Lo que solo ve la administración: la base de datos no se lo da a nadie más. */
type Bought = { product_id: string; cost_price: number | null; suppliers: { name: string } | null };
const ranges = ["1 a 2", "3 a 5", "6 a 11", "12 o más"];

/** La vendedora sube la foto que le mandó un cliente y ve qué artículo es, su precio y lo que queda. */
export default function AdminPhotoSearch() {
  const staff = useStaff();
  const [matches, setMatches] = useState<PhotoMatches | null>(null);
  const [products, setProducts] = useState<Found[] | null>(null);
  const [wholesale, setWholesale] = useState<Record<string, number[]>>({});
  const [wholesaleOffers, setWholesaleOffers] = useState<WholesaleOffers>({});
  const [bought, setBought] = useState<Record<string, Bought> | null>(null);
  const [errorMessage, setErrorMessage] = useState("");
  const turn = useRef(0);
  if (staff.role !== "admin" && staff.role !== "seller") return <p>Tu puesto no tiene acceso a esta pantalla.</p>;

  async function show(found: PhotoMatches | null) {
    const current = ++turn.current;
    setMatches(found);
    setProducts(null);
    setBought(null);
    setErrorMessage("");
    if (!found) return;
    if (found.ids.length === 0) return setProducts([]);
    const supabase = getSupabaseBrowserClient()!;
    const [{ data, error }, { data: prices, error: pricesError }, costs] = await Promise.all([
      supabase.from("inventory_products")
        .select(`id, name, description, retail_price, needs_data, is_listed, ${offerColumns}, inventory_variants(id, color, design, size, stock), inventory_variant_images(color, storage_path, sort_order)`)
        .in("id", found.ids).returns<Found[]>(),
      supabase.rpc("customer_prices", { p_units: wholesaleMinimum }),
      staff.role === "admin" ? supabase.from("inventory_product_costs").select("product_id, cost_price, suppliers(name)").in("product_id", found.ids).returns<Bought[]>() : null,
    ]);
    if (current !== turn.current) return;
    if (costs?.error) reportBackground("No se pudieron cargar el costo y el suplidor.", costs.error);
    else if (costs) setBought(Object.fromEntries(costs.data!.map((item) => [item.product_id, item])));
    if (pricesError) reportBackground("No se pudieron cargar los precios al por mayor.", pricesError);
    else {
      const { prices: tiers, offers } = prices as { prices: Record<string, number[]>; offers?: WholesaleOffers };
      setWholesale(tiers);
      setWholesaleOffers(offers ?? {});
    }
    if (error) {
      reportBackground("No se pudieron cargar los productos de la foto.", error);
      return setErrorMessage("No se pudieron cargar los productos. Inténtalo otra vez.");
    }
    // Primero lo que ya se puede vender y lo que queda; lo que está por completar va al final.
    const rank = (product: Found) => product.needs_data || product.retail_price === null ? 2 : product.inventory_variants.some((variant) => variant.stock > 0) ? 0 : 1;
    setProducts(found.ids.flatMap((id) => data.find((product) => product.id === id) ?? []).sort((one, other) => rank(one) - rank(other)));
  }

  const photoOf = (product: Found) => {
    const sorted = [...product.inventory_variant_images].sort((one, other) => one.sort_order - other.sort_order);
    const photo = (matches?.photo?.id === product.id && sorted.find((item) => item.color === matches.photo?.color)) || sorted[0];
    return photo && getSupabaseBrowserClient()!.storage.from("product-images").getPublicUrl(photo.storage_path).data.publicUrl;
  };
  const card = (product: Found) => {
    const photo = photoOf(product);
    const offer = offerOf(product);
    const same = matches?.photo?.id === product.id ? matches.photo.color : "";
    return (
      <li key={product.id}>
        {photo ? <Image src={photo} alt={product.name} width={220} height={220} /> : <span className="staff-pill">Sin foto</span>}
        <div>
          <h3>{product.name}</h3>
          {same && <p><span className="staff-pill is-route">Es este: {same}</span></p>}
          {product.needs_data || product.retail_price === null
            ? <p className="voucher-warning">Está por completar: todavía no se puede vender.</p>
            : <p><strong>{money(offer ?? Number(product.retail_price))}</strong> al detalle {offer !== null && <span className="staff-pill is-out">{offerNames[product.offer_kind]}</span>}</p>}
          {wholesale[product.id] && <p>Al por mayor: {wholesale[product.id].map((price, index) => `${ranges[index]}: ${money(Number(price))}`).join(" · ")}</p>}
          {wholesaleOffers[product.id] && <p><strong>{money(Number(wholesaleOffers[product.id].price))}</strong> al por mayor <span className="staff-pill is-out">{offerNames[wholesaleOffers[product.id].kind]}</span></p>}
          {bought && <dl className="photo-bought"><div><dt>Suplidor</dt><dd>{bought[product.id]?.suppliers?.name ?? "Sin suplidor"}</dd></div><div><dt>Costo</dt><dd>{bought[product.id]?.cost_price ? money(Number(bought[product.id].cost_price)) : "Sin costo"}</dd></div></dl>}
          <ul className="photo-options">
            {product.inventory_variants.map((variant) => <li key={variant.id} className={same && (variant.color || variant.design) === same ? "is-same" : undefined}><span>{[variant.color, variant.design, variant.size].filter(Boolean).join(" · ") || "Única opción"}</span><strong>{variant.stock > 0 ? `${variant.stock.toLocaleString("es-DO")} disponibles` : "Agotado"}</strong></li>)}
          </ul>
          {!product.needs_data && product.retail_price !== null && product.inventory_variants.some((variant) => variant.stock > 0) && <Link className="staff-button" href={`/admin/pedidos/nuevo?producto=${product.id}`}>Apartar a un cliente</Link>}
          {!product.is_listed && <small>No sale en la página web.</small>}
        </div>
      </li>
    );
  };
  const exact = products?.filter((product) => matches?.exactIds.includes(product.id)) ?? [];
  const similar = products?.filter((product) => !matches?.exactIds.includes(product.id)) ?? [];

  return (
    <>
      <div className="staff-heading"><h1>Buscar por foto</h1><Link className="staff-button is-light" href="/admin/pedidos/nuevo">Nuevo pedido</Link></div>
      <section className="staff-card">
        <p>¿Un cliente te mandó una foto y no sabes qué artículo es? Escanéala y el sistema lo busca.</p>
        <PhotoLookup onFound={(found) => void show(found)} />
        {errorMessage && <p className="staff-error" role="alert">{errorMessage}</p>}
        {matches && !products && !errorMessage && <p>Cargando…</p>}
        {products?.length === 0 && <p className="voucher-warning">No encontramos ese artículo ni uno parecido.</p>}
      </section>
      {exact.length > 0 && <section className="staff-card"><h2>Es este artículo</h2><ul className="photo-results">{exact.map(card)}</ul></section>}
      {similar.length > 0 && <section className="staff-card"><h2>{exact.length > 0 ? "También se parecen" : "No encontramos el mismo, pero estos se parecen"}</h2><ul className="photo-results">{similar.map(card)}</ul></section>}
    </>
  );
}
