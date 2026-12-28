import { productLimit } from "@/lib/limits";

/** Lo que responde el sistema al cambiar o confirmar un pedido, en palabras. */
const errors: Record<string, string> = {
  PRODUCT_LIMIT: `El máximo es de ${productLimit} unidades de un mismo producto por pedido, sumando colores y tallas.`,
  OUT_OF_STOCK: "No quedan tantas unidades de ese artículo.",
  PRODUCT_NOT_AVAILABLE: "Ese producto no tiene precio o está por completar.",
  CUSTOMER_CODE_CANCELLED: "El código de este cliente está cancelado. No se le puede vender.",
  CUSTOMER_DATA_INCOMPLETE: "Completa los datos del cliente antes de hacerle un apartado o pedido.",
  PRICE_CHANGED: "Un precio cambió. Revisa el total y confirma otra vez.",
  INVALID_TRANSFER: "La parte por transferencia debe ser menor que el total.",
  INVALID_CHARGE: "El descuento debe ser menor que el subtotal, y el envío no puede ser negativo.",
  BELOW_DEPOSIT: "El pedido no puede quedar por debajo de lo que el cliente ya abonó.",
  CART_EXPIRED: "Este apartado venció y sus unidades volvieron a las existencias.",
};

/** null si no es un problema conocido. */
export function orderErrorText(message: string) {
  const known = Object.keys(errors).find((code) => message.includes(code));
  return known ? errors[known] : null;
}
