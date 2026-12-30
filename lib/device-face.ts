/** Entrar con el rostro en este dispositivo, con la cámara de la página y sin llaves de acceso. Las medidas del rostro se quedan aquí: a Winkel no le llegan. Solo abre una cuenta que ya había entrado en este mismo dispositivo. */
const key = "winkel-rostros";
/** Lo lejos que pueden quedar dos lecturas de la misma persona. */
const limit = 0.5;

function faces(): Record<string, number[]> {
  try {
    return JSON.parse(window.localStorage.getItem(key) ?? "{}") as Record<string, number[]>;
  } catch {
    return {};
  }
}

export const canReadFaces = () => Boolean(navigator.mediaDevices?.getUserMedia);
export const hasFace = (email: string) => faces()[email]?.length === 128;
export const saveFace = (email: string, face: number[]) => window.localStorage.setItem(key, JSON.stringify({ ...faces(), [email]: face.map((value) => Number(value.toFixed(5))) }));
export function forgetFace(email: string) {
  const all = faces();
  delete all[email];
  window.localStorage.setItem(key, JSON.stringify(all));
}
/** La cuenta cambió de correo: su rostro sigue sirviendo. */
export function moveFace(from: string, to: string) {
  const face = faces()[from];
  if (!face) return;
  forgetFace(from);
  saveFace(to, face);
}
export function isFaceOf(email: string, face: number[]) {
  const saved = faces()[email];
  return saved?.length === 128 && Math.hypot(...saved.map((value, index) => value - face[index])) <= limit;
}
