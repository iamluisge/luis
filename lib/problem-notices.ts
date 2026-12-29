import type { SupabaseClient } from "@supabase/supabase-js";
import { publicSite } from "@/lib/deliveries";
import { emailAccount, hasEmail } from "@/lib/email";
import { hasWhaticket, sendWhatsApp } from "@/lib/whaticket";

type Claimed = { id: string; number: number; body: string; contact: string | null; customer_name: string | null; page: string | null; device: string | null };

/** Avisa al administrador principal de los problemas reportados: por correo o, si no está configurado, por WhatsApp. */
export async function sendProblemNotices(client: SupabaseClient) {
  if (!hasEmail() && !hasWhaticket()) return 0;
  const { data: admins, error: adminsError } = await client.from("profiles").select("id, full_name, phone_normalized").eq("is_owner", true).returns<{ id: string; full_name: string; phone_normalized: string | null }[]>();
  if (adminsError) throw adminsError;
  const phoneOf = (admin: { phone_normalized: string | null }) => admin.phone_normalized?.replace(/^1(?=\d{10}$)/, "") ?? "";
  const { data, error } = await client.rpc("claim_problem_reports");
  if (error) throw error;
  for (const report of data as Claimed[]) {
    const link = `${publicSite()}/admin/problemas`;
    const from = [report.customer_name ?? "Sin cuenta", report.contact].filter(Boolean).join(" · ");
    try {
      if (hasEmail()) {
        for (const admin of admins) {
          await emailAccount(client, admin.id, `problema-${report.id}-${admin.id}`, `Problema reportado en la página N.º ${report.number}`,
            `${report.body}\n\nLo reportó: ${from}\nPágina: ${report.page ?? "—"}\nEquipo: ${report.device ?? "—"}\n\nMira las fotos y videos aquí: ${link}`);
        }
      } else {
        const recipients = admins.filter((admin) => /^\d{10}$/.test(phoneOf(admin)));
        const failure = recipients.length > 0 && await sendWhatsApp(recipients.map((admin) => ({ phone: phoneOf(admin), name: admin.full_name, body: `Problema reportado en la página N.º ${report.number}: ${report.body.slice(0, 400)}\nLo reportó: ${from}\nFotos y videos: ${link}`, variables: [admin.full_name, String(report.number), report.body.slice(0, 400), from, link] })),
          { campaign: "Problemas reportados", template: "problem", urgent: true });
        if (failure && failure !== "no_answer") throw new Error(`WhaTicket: ${failure}`);
      }
    } catch (cause) {
      console.error(`No se pudo avisar del problema ${report.number}.`, cause);
      await client.from("problem_reports").update({ notified_at: null }).eq("id", report.id);
    }
  }
  return (data as Claimed[]).length;
}
