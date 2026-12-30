/** Lo último que cargó cada pantalla del panel: al volver sale al instante, mientras llega lo nuevo. Se borra al cerrar la página y es de cada persona. */
const memory = new Map<string, unknown>();

export function recall<T>(staffId: string, screen: string) {
  return memory.get(`${staffId}/${screen}`) as T | undefined;
}

export function keep(staffId: string, screen: string, value: unknown) {
  memory.set(`${staffId}/${screen}`, value);
}

/** Todas las pantallas que enseñan los productos comparten la misma lista. */
export const catalogScreen = "productos";
