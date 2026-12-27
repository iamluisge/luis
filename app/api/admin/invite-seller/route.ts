import { publicSite } from "@/lib/deliveries";
import { createClient } from "@supabase/supabase-js";
import { NextResponse, type NextRequest } from "next/server";

export const runtime = "nodejs";

function jsonError(message: string, status: number) {
  return NextResponse.json({ error: message }, { status });
}

export async function POST(request: NextRequest) {
  const supabaseUrl = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const publishableKey =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;
  const serviceRoleKey = process.env.SUPABASE_SERVICE_ROLE_KEY;

  if (!supabaseUrl || !publishableKey || !serviceRoleKey) {
    return jsonError("Falta configurar Supabase en el servidor.", 503);
  }

  const authorization = request.headers.get("authorization");
  const accessToken = authorization?.match(/^Bearer\s+(.+)$/i)?.[1];
  if (!accessToken) return jsonError("Inicia sesión como administradora.", 401);

  const userClient = createClient(supabaseUrl, publishableKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: authData, error: authError } =
    await userClient.auth.getUser(accessToken);

  if (authError || !authData.user) {
    return jsonError("La sesión expiró. Inicia sesión de nuevo.", 401);
  }

  const adminClient = createClient(supabaseUrl, serviceRoleKey, {
    auth: { autoRefreshToken: false, persistSession: false },
  });
  const { data: profile, error: profileError } = await adminClient
    .from("profiles")
    .select("role")
    .eq("id", authData.user.id)
    .maybeSingle();

  if (profileError) {
    console.error("No se pudo validar el rol que invita a una vendedora.", profileError);
    return jsonError("No se pudo validar tu cuenta.", 500);
  }
  if (profile?.role !== "admin") {
    return jsonError("Solo una administradora puede crear cuentas de vendedora.", 403);
  }

  let body: unknown;
  try {
    body = await request.json();
  } catch {
    return jsonError("La solicitud no tiene un formato válido.", 400);
  }

  if (typeof body !== "object" || body === null || Array.isArray(body)) {
    return jsonError("Completa el nombre y el correo de la vendedora.", 400);
  }

  const { name, email } = body as Record<string, unknown>;
  if (
    typeof name !== "string" ||
    name.trim().length < 2 ||
    name.trim().length > 100 ||
    typeof email !== "string" ||
    email.trim().length > 254 ||
    !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email.trim())
  ) {
    return jsonError("Revisa el nombre y el correo electrónico.", 400);
  }

  const siteUrl = process.env.NEXT_PUBLIC_SITE_URL ? publicSite() : request.nextUrl.origin;
  const { data: inviteData, error: inviteError } =
    await adminClient.auth.admin.inviteUserByEmail(email.trim().toLowerCase(), {
      data: { full_name: name.trim() },
      redirectTo: `${siteUrl}/?account=verified`,
    });

  if (inviteError) {
    const alreadyExists =
      inviteError.message.toLowerCase().includes("already") ||
      inviteError.message.toLowerCase().includes("registered");
    return jsonError(
      alreadyExists
        ? "Ese correo ya tiene una cuenta. No se creó otra vendedora."
        : "No se pudo enviar la invitación. Verifica el correo y la configuración de email.",
      alreadyExists ? 409 : 502,
    );
  }

  if (!inviteData.user) {
    return jsonError("Supabase no devolvió la cuenta invitada.", 502);
  }

  const { error: roleError } = await adminClient
    .from("profiles")
    .update({ full_name: name.trim(), role: "seller" })
    .eq("id", inviteData.user.id);

  if (roleError) {
    console.error("No se pudo asignar el rol de vendedora a la invitación.", roleError);
    const { error: rollbackError } = await adminClient.auth.admin.deleteUser(
      inviteData.user.id,
    );
    if (rollbackError) {
      console.error("No se pudo cancelar la invitación incompleta.", rollbackError);
    }
    return jsonError("No se pudo completar la cuenta de vendedora.", 500);
  }

  return NextResponse.json({ message: "Invitación enviada al correo indicado." });
}
