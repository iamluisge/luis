import { NextResponse } from "next/server";
import type { Payroll } from "@/lib/attendance";
import { payReceiptBucket } from "@/lib/payments";
import { payReport, type Payment } from "@/lib/pay-report";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp, uploadPhoto } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const answer = (body: Record<string, unknown>, status = 200) => NextResponse.json(body, { status, headers: { "Cache-Control": "no-store" } });
const errors: Record<string, string> = {
  NO_WHATSAPP: "No tiene un WhatsApp confirmado. Confírmalo en su cuadro de la nómina.",
  JUST_SENT: "Se le acaba de enviar. Espera un minuto para repetirlo.",
  OWN_ACCOUNT: "No puedes enviarte tu propio reporte.",
  INVALID_PERIOD: "Esa quincena no se puede enviar.",
  ADMIN_REQUIRED: "Solo la administración puede enviarlo.",
};

/** Manda a un empleado su reporte de pago. Todo se calcula aquí, con el permiso de quien lo pide: la página no decide el texto ni el número. */
export async function POST(request: Request) {
  const token = getAccessToken(request);
  const client = token ? getSupabaseClient(token) : null;
  if (!client) return answer({ error: "Entra otra vez a tu cuenta." }, 401);
  const { account, starts } = (await request.json().catch(() => null) ?? {}) as { account?: unknown; starts?: unknown };
  if (typeof account !== "string" || !/^[0-9a-f-]{36}$/i.test(account) || typeof starts !== "string" || !/^\d{4}-\d{2}-\d{2}$/.test(starts)) return answer({ error: "Faltan datos." }, 400);
  if (!hasWhaticket()) return answer({ error: sendFailures.not_configured.message }, 503);

  const [payroll, debts, payments] = await Promise.all([client.rpc("admin_payroll", { p_starts: starts }), client.rpc("admin_staff_debts", { p_starts: starts }), client.rpc("admin_pay_reports", { p_starts: starts })]);
  const failed = payroll.error ?? debts.error ?? payments.error;
  const person = (payroll.data as Payroll | null)?.employees.find(({ id }) => id === account);
  if (failed || !person) {
    if (failed) console.error("No se pudo preparar el reporte de pago.", failed);
    return answer({ error: "No se pudo preparar el reporte." }, failed?.code === "42501" ? 403 : 500);
  }
  if (person.salary === null) return answer({ error: "Ponle primero el sueldo en Empleados." }, 400);

  const { data, error } = await client.rpc("admin_start_pay_report", { p_account: account, p_starts: starts });
  if (error) {
    const known = Object.keys(errors).find((code) => error.message.includes(code));
    if (!known) console.error("No se pudo empezar el envío del reporte.", error);
    return answer({ error: known ? errors[known] : "No se pudo enviar. Inténtalo otra vez." }, known ? 400 : 500);
  }
  const { phone, before } = data as { phone: string; before: string | null };
  let payment = person.paid_at ? (payments.data as (Payment & { id: string })[]).find(({ id }) => id === account) : undefined;
  let photo: string | undefined;
  if (payment?.receipt) {
    try {
      const receipt = await client.storage.from(payReceiptBucket).download(payment.receipt);
      if (receipt.error) throw receipt.error;
      photo = await uploadPhoto(await receipt.data.arrayBuffer(), "comprobante.jpg", "image/jpeg");
    } catch (cause) {
      // El desglose sale igual, sin decir que lleva el comprobante.
      console.error("No se pudo adjuntar el comprobante del pago.", cause);
      payment = { ...payment, receipt: null };
    }
  }
  const body = payReport(person, payroll.data as Payroll, starts, (debts.data as { id: string; from_payroll: number; balance: number }[]).find(({ id }) => id === account), payment);
  const failure = await sendWhatsApp([{ phone, name: person.name, variables: [person.name, body], body, photo }], { campaign: "Reporte de pago", template: "system", urgent: true });
  if (!failure) return answer({ sent: true });
  console.error(`No salió el reporte de pago: ${failure}`);
  const { error: undoError } = await client.rpc("admin_undo_pay_report", { p_account: account, p_starts: starts, p_before: before });
  if (undoError) console.error("El reporte quedó como enviado, pero no salió.", undoError);
  return answer({ error: sendFailures[failure].message }, sendFailures[failure].status);
}
