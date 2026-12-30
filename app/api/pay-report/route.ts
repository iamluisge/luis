import { NextResponse } from "next/server";
import type { Payroll } from "@/lib/attendance";
import { payReceiptBucket } from "@/lib/payments";
import { payReport, type IdleSpell, type Payment } from "@/lib/pay-report";
import { payReportPhoto } from "@/lib/pay-report-photo";
import { getAccessToken, getSupabaseClient } from "@/lib/supabase-server";
import { hasWhaticket, sendFailures, sendWhatsApp, uploadPhoto } from "@/lib/whaticket";

export const runtime = "nodejs";
export const maxDuration = 60;

const captionLimit = 1000;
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
  const debt = (debts.data as { id: string; from_payroll: number; balance: number }[]).find(({ id }) => id === account);
  const record = (payments.data as (Payment & { id: string; idles?: IdleSpell[] })[]).find(({ id }) => id === account);
  const payment = person.paid_at ? record : undefined;
  const reportPhoto = payReportPhoto(person, payroll.data as Payroll, starts, debt, payment, record?.idles).then((image) => uploadPhoto(image, "reporte-de-pago.png"))
    .catch((cause) => { console.error("No se pudo hacer la imagen del reporte de pago.", cause); return undefined; });
  const receiptPhoto = !payment?.receipt ? undefined : client.storage.from(payReceiptBucket).download(payment.receipt).then(async ({ data: receipt, error: missing }) => {
    if (missing) throw missing;
    return uploadPhoto(await receipt.arrayBuffer(), "comprobante.jpg", "image/jpeg");
  }).catch((cause) => { console.error("No se pudo adjuntar el comprobante del pago.", cause); return undefined; });
  const [photo, receipt] = await Promise.all([reportPhoto, receiptPhoto]);

  // Si no se pudo adjuntar el comprobante, el reporte sale igual, sin decir que lo lleva.
  const body = payReport(person, payroll.data as Payroll, starts, debt, payment && { ...payment, receipt: receipt ? payment.receipt : null }, record?.idles);
  const send = (text: string, image?: string) => sendWhatsApp([{ phone, name: person.name, variables: [person.name, text], body: text, photo: image }], { campaign: "Reporte de pago", template: "system", urgent: true });
  // Debajo de una foto WhatsApp solo deja escribir unas mil letras: el detalle largo va en el mensaje que sigue.
  const fits = !photo || body.length <= captionLimit;
  const failure = await send(fits ? body : "*Winkel · Reporte de pago*\nAbajo te lo dejamos también por escrito. 👇", photo);
  if (failure) {
    console.error(`No salió el reporte de pago: ${failure}`);
    const { error: undoError } = await client.rpc("admin_undo_pay_report", { p_account: account, p_starts: starts, p_before: before });
    if (undoError) console.error("El reporte quedó como enviado, pero no salió.", undoError);
    return answer({ error: sendFailures[failure].message }, sendFailures[failure].status);
  }
  const rest: [string, string?][] = [...(fits ? [] : [[body]] as [string][]), ...(receipt ? [["*Winkel* · Comprobante de tu transferencia", receipt]] as [string, string][] : [])];
  for (const [text, image] of rest) {
    // Un respiro para que lleguen en orden.
    await new Promise((done) => setTimeout(done, 3000));
    const problem = await send(text, image);
    if (!problem) continue;
    console.error(`El reporte de pago salió incompleto: ${problem}`);
    return answer({ error: `Le llegó la imagen, pero no ${image ? "el comprobante" : "el detalle por escrito"}. Envíalo otra vez en un minuto.` }, 502);
  }
  return answer({ sent: true });
}
