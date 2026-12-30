import { newId } from "@/lib/new-id";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export const voucherBucket = "payment-vouchers";
/** Fotos y firmas que toma el delivery. */
export const proofBucket = "delivery-proofs";
/** Comprobantes de lo que se le transfirió a un empleado. */
export const payReceiptBucket = "pay-receipts";

export type BankAccount = { id: string; bank: string; kind: "Ahorros" | "Corriente"; number: string; holder: string; document: string | null; is_active: boolean };
export const bankAccountColumns = "id, bank, kind, number, holder, document, is_active";

/** Sube una foto a la carpeta privada de la cuenta y devuelve su ruta. */
async function uploadPrivatePhoto(bucket: string, file: File): Promise<string> {
  const supabase = getSupabaseBrowserClient()!;
  const photo = await compressPhoto(file, 1600);
  const { data, error } = await supabase.auth.getSession();
  if (error) throw error;
  if (!data.session) throw new Error("La sesión expiró. Inicia sesión de nuevo.");
  const path = `${data.session.user.id}/${newId()}.jpg`;
  const { error: uploadError } = await supabase.storage.from(bucket).upload(path, photo, { contentType: "image/jpeg" });
  if (uploadError) {
    console.error("No se pudo subir la foto.", uploadError);
    throw new Error("No se pudo subir la foto. Inténtalo otra vez.");
  }
  return path;
}
export const uploadVoucher = (file: File) => uploadPrivatePhoto(voucherBucket, file);
export const uploadPayReceipt = (file: File) => uploadPrivatePhoto(payReceiptBucket, file);
export const uploadProof = (file: File) => uploadPrivatePhoto(proofBucket, file);

/** Ese papel ya se había usado: "message" dice cuál es. */
export class RepeatedReceipt extends Error {}
async function refuseRepeated(path: string, amount: number, voucher: boolean) {
  const { data } = await getSupabaseBrowserClient()!.auth.getSession();
  const response = await fetch("/api/receipt-check", { method: "POST", headers: { "Content-Type": "application/json", Authorization: `Bearer ${data.session?.access_token}` }, body: JSON.stringify({ path, amount, voucher }) });
  const answer = await response.json().catch(() => null) as { repeated?: string | null } | null;
  if (answer?.repeated) throw new RepeatedReceipt(answer.repeated);
  if (!response.ok) throw new Error(`No se pudo comprobar el recibo: HTTP ${response.status}`);
}
/** Sube el recibo o el depósito del delivery, y no lo deja pasar si ya estaba registrado. */
export async function uploadReceipt(file: File, amount: number) {
  const path = await uploadProof(file);
  await refuseRepeated(path, amount, false);
  return path;
}
/** Sube el comprobante de un cliente, y no lo deja pasar si la tienda ya lo había confirmado en otro pago. */
export async function uploadNewVoucher(file: File, amount: number) {
  const path = await uploadVoucher(file);
  try {
    await refuseRepeated(path, amount, true);
  } catch (error) {
    if (error instanceof RepeatedReceipt) throw error;
    // Un pedido no se pierde por esto: administración revisa el comprobante antes de confirmarlo.
    console.warn("El comprobante se envió sin comprobar si ya se había usado.", error);
  }
  return path;
}
export const usedVoucher = "Este pago no se puede enviar: ese comprobante ya se había usado y la tienda lo confirmó anteriormente.";
export const repeatedReceipt = (error: unknown, paper: string) => error instanceof RepeatedReceipt ? error.message
  : (error as { message?: string })?.message?.includes("REPEATED_RECEIPT") ? `${paper} ya está registrado. No se puede subir dos veces.` : "";

/** Lo que la inteligencia artificial pudo leer en un comprobante. */
export type VoucherReading = { is_voucher: boolean; reference: string; amount: number | null; date: string; bank: string; account: string; sender: string };
/** Lo que administración comprobó antes de confirmar. */
export type CheckedVoucher = { reference: string; hash: string | null; amount: number | null };

export const voucherErrorText = (error: { code?: string; message: string }) =>
  error.code === "23505" || error.message.includes("voucher_reference_once") || error.message.includes("voucher_image_once")
    ? "Este comprobante ya se confirmó en otro pedido. No se puede confirmar dos veces."
    : error.message.includes("VOUCHER_UNCHECKED") || error.message.includes("REFERENCE_REQUIRED") ? "No se pudo comprobar la foto. Cierra e inténtalo otra vez."
    : error.message.includes("RECEIVED_LESS") ? "El comprobante es por menos de lo que debe pagar. Recházalo y dile al cliente cuánto falta."
    : error.message.includes("CREDIT_SPENT") ? "El cliente ya usó ese saldo a favor en otro pedido." : "";
