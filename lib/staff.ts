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

// Los empleados entran con un usuario. Supabase solo conoce correos: por dentro es una
// dirección que no recibe nada. La base de datos usa la misma en "staff_login".
const staffDomain = "@personal.winkel.com.do";
/** Lo que se escribió para entrar, como lo conoce Supabase. */
export const loginEmail = (text: string) => {
  const login = text.trim().toLowerCase();
  return !login || login.includes("@") ? login : login + staffDomain;
};
/** El usuario de una cuenta del personal, o vacío si entra con correo. */
export const usernameOf = (email: string) => email.endsWith(staffDomain) ? email.slice(0, -staffDomain.length) : "";
/** Cómo se escribe un usuario, del personal o de un cliente. La base de datos exige lo mismo en "staff_login". */
export const usernameField = { minLength: 3, maxLength: 30, autoCapitalize: "none", spellCheck: false, pattern: "\\s*[A-Za-z0-9]+([._\\-][A-Za-z0-9]+)*\\s*" };
