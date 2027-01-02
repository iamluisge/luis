import { NextResponse } from "next/server";
import { catalogLink, catalogMessage, catalogPath, catalogViewOf } from "@/lib/customer-catalog";
import { publicSite } from "@/lib/deliveries";
import { getAccessToken, getSupabaseClient, isSelling } from "@/lib/supabase-server";
import { sendFailures, sendWhatsApp } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 45;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Manda el enlace del catálogo a un solo número. Lo usan las vendedoras y la administración. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  if (!token || !client) return fail("Inicia sesión otra vez.", 401);
  try {
    if (!await isSelling(client, token)) return fail("Tu puesto no puede enviar el catálogo.", 403);
  } catch {
    return fail("No se pudo comprobar tu cuenta. Inténtalo otra vez.", 500);
  }
  const body = await request.json().catch(() => null) as { phone?: unknown } | null;
  const phone = typeof body?.phone === "string" ? body.phone : "";
  if (!/^[2-9]\d{9}$/.test(phone)) return fail("Escribe el número completo, con sus 10 dígitos.", 400);

  // Sin publicar, el enlace no abriría. Desde otro país contesta 451, y eso está bien.
  const page = await fetch(`${publicSite()}${catalogPath}`, { cache: "no-store", signal: AbortSignal.timeout(8000) }).catch(() => null);
  if (!page || page.status === 404 || page.status >= 500) return fail("La página del catálogo todavía no está publicada, así que el enlace no abriría.", 503);

  const { data: customer, error } = await client.from("customers").select("first_name, price_type").eq("phone", phone).limit(1).maybeSingle();
  if (error) console.error("No se pudo buscar el nombre del cliente; el catálogo sale sin él.", error);
  const name = customer?.first_name ?? "";
  const view = catalogViewOf(Boolean(customer), customer?.price_type ?? null);
  const link = catalogLink(publicSite(), view);
  const failure = await sendWhatsApp([{ phone, name: name || phone, body: catalogMessage(name, link, view), variables: [name || "cliente", link] }], { campaign: "Catálogo", template: "catalog", urgent: true, needsCredits: true });
  if (failure) return fail(sendFailures[failure].message, sendFailures[failure].status);
  return NextResponse.json({ name });
}
