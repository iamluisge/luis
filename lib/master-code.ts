/** Lo que contesta la base de datos al usar el código máster; "ok" es que lo aceptó. */
export type MasterCodeResult = "ok" | "wrong" | "blocked";
export const masterCodeErrors: Record<Exclude<MasterCodeResult, "ok">, string> = {
  wrong: "Ese no es el código máster. Pídeselo al administrador principal.",
  blocked: "Demasiados intentos. Espera 15 minutos para probar otra vez.",
};
export const masterCodeMissing = "Falta un paso: administración debe ejecutar en Supabase el archivo 20261226360000_master_code.sql.";
