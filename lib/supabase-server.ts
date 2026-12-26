import { createClient } from "@supabase/supabase-js";

export function getSupabaseClient(accessToken?: string) {
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL;
  const key =
    process.env.NEXT_PUBLIC_SUPABASE_PUBLISHABLE_KEY ??
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY;

  if (!url || !key) return null;
  return createClient(url, key, {
    auth: { autoRefreshToken: false, persistSession: false },
    ...(accessToken
      ? { global: { headers: { Authorization: `Bearer ${accessToken}` } } }
      : {}),
  });
}

export function getAccessToken(request: Request) {
  return request.headers.get("authorization")?.match(/^Bearer\s+(.+)$/i)?.[1];
}

export async function isAdmin(client: NonNullable<ReturnType<typeof getSupabaseClient>>, accessToken: string) {
  const { data: authData, error: authError } = await client.auth.getUser(accessToken);
  if (authError || !authData.user) return false;

  const { data: profile, error } = await client
    .from("profiles")
    .select("role")
    .eq("id", authData.user.id)
    .maybeSingle();
  if (error) {
    console.error("No se pudo validar el rol de inventario.", error);
    throw new Error("No se pudo validar tu cuenta.");
  }
  return profile?.role === "admin";
}
