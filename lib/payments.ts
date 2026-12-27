import { newId } from "@/lib/new-id";
import { compressPhoto } from "@/lib/photo";
import { getSupabaseBrowserClient } from "@/lib/supabase-browser";

export const voucherBucket = "payment-vouchers";
/** Fotos y firmas que toma el delivery. */
export const proofBucket = "delivery-proofs";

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
export const uploadProof = (file: File) => uploadPrivatePhoto(proofBucket, file);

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
