import { createClient } from "@supabase/supabase-js";
import { NextResponse } from "next/server";
import { sendProblemNotices } from "@/lib/problem-notices";

export const runtime = "nodejs";
export const maxDuration = 60;

/** Manda a administración los reportes pendientes. Cualquiera puede llamarla: no recibe ni devuelve datos. */
export async function POST() {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const serviceKey = process.env.SUPABASE_SERVICE_ROLE_KEY;
  if (!url || !serviceKey) return NextResponse.json({ sent: false }, { status: 503 });
  try {
    await sendProblemNotices(createClient(url, serviceKey, { auth: { autoRefreshToken: false, persistSession: false } }));
    return NextResponse.json({ sent: true });
  } catch (error) {
    console.error("No se pudo avisar de los problemas reportados.", error);
    return NextResponse.json({ sent: false }, { status: 500 });
  }
}
