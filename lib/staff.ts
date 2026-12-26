export const staffRoleNames = {
  admin: "Administrador",
  seller: "Vendedora",
  packer: "Empacador",
  delivery: "Delivery",
} as const;

export type StaffRole = keyof typeof staffRoleNames;

const staffKey = "winkel-staff";

export function isStaffRole(role: unknown): role is StaffRole {
  return typeof role === "string" && Object.hasOwn(staffRoleNames, role);
}

// Solo sirve para abrir antes el sistema interno. No da acceso a nada: el rol
// se comprueba siempre en Supabase.
export function markStaffDevice(isStaff: boolean) {
  if (isStaff) window.localStorage.setItem(staffKey, "1");
  else window.localStorage.removeItem(staffKey);
}

export function isStaffDevice() {
  return window.localStorage.getItem(staffKey) === "1";
}

// El personal solo ve la tienda si la abre desde el sistema (?ver=tienda).
export function isStorePreview() {
  return new URLSearchParams(window.location.search).get("ver") === "tienda";
}
