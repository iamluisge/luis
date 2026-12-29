import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { photoPrint } from "@/lib/photo-print";
import { repeatedPhotos } from "@/lib/product-prints";
import { getAccessToken, getSupabaseClient, isAdmin } from "@/lib/supabase-server";

export const runtime = "nodejs";
export const maxDuration = 60;

const fail = (error: string, status: number) => NextResponse.json({ error }, { status });

/** Antes de registrar un producto: dice cuáles de las fotos elegidas ya las tiene otro. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token && getSupabaseClient(token);
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!token || !client) return fail("Inicia sesión como administrador.", 401);
  if (!url || !serviceKey) return fail("Falta configurar Supabase.", 503);
  try {
    if (!(await isAdmin(client, token))) return fail("Solo la administración puede registrar productos.", 403);
    const form = await request.formData();
    const photos = form.getAll("photo").filter((photo): photo is File => photo instanceof File).slice(0, 50);
    const product = form.get("product");
    const service = createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } });
    const prints = await Promise.all(photos.map(async (photo) => photoPrint(await photo.arrayBuffer())));
    return NextResponse.json(await repeatedPhotos(service, prints, typeof product === "string" ? product : "", 25_000));
  } catch (cause) {
    console.error("No se pudo comprobar si las fotos están repetidas.", cause);
    return fail("No se pudo comprobar si las fotos ya están en otro producto.", 503);
  }
}
