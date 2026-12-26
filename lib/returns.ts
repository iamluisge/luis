/** Lo que devuelve "return_json". */
export type ReturnRequest = {
  id: string;
  number: number;
  kind: "change" | "return";
  status: "requested" | "collected" | "received" | "cancelled";
  source: "web" | "store";
  note: string | null;
  created_at: string;
  created_by_name: string | null;
  missed_at: string | null;
  collected_at: string | null;
  collected_by_name: string | null;
  received_at: string | null;
  restocked: boolean | null;
  invoice_number: number;
  customer_id: string;
  customer: string;
  phone: string | null;
  items: { variant_id: string; quantity: number; collected: number | null; product_name: string; option_name: string }[];
};
/** Lo que devuelve "returnable_invoice". */
export type ReturnableInvoice = {
  invoice_number: number;
  customer_id: string;
  customer: string;
  code: string;
  until: string;
  expired: boolean;
  items: { variant_id: string; product_name: string; option_name: string; available: number }[];
};
export const returnKinds = { change: "Cambio", return: "Devolución" } as const;
export const returnStates = { requested: "Por recoger", collected: "Lo tiene el delivery", received: "Recibido en la tienda", cancelled: "Cancelado" } as const;
// La base de datos aplica el mismo plazo en "returnable_invoice".
export const returnDays = 9;
