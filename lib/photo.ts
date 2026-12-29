const MAX_SOURCE_IMAGE_SIZE = 20 * 1024 * 1024;
const MAX_COMPRESSED_IMAGE_SIZE = 3 * 1024 * 1024;

/** La carpeta de las fotos de un color. */
export function colorFolder(color: string) {
  return color.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLocaleLowerCase("es")
    .replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "general";
}

/** Reduce la foto en el navegador antes de enviarla a analizar. */
export async function compressPhoto(file: File, maxDimension = 1200): Promise<Blob> {
  if (!file.type.startsWith("image/")) {
    throw new Error("Elige un archivo de imagen.");
  }
  if (file.size > MAX_SOURCE_IMAGE_SIZE) {
    throw new Error("La foto debe pesar menos de 20 MB.");
  }
  if (typeof createImageBitmap !== "function") {
    throw new Error("Este navegador no puede procesar la foto. Prueba con una imagen JPG o PNG.");
  }

  let bitmap: ImageBitmap;
  try {
    bitmap = await createImageBitmap(file);
  } catch {
    throw new Error("No pudimos leer la foto. Prueba con una imagen JPG o PNG.");
  }

  const scale = Math.min(1, maxDimension / Math.max(bitmap.width, bitmap.height));
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(bitmap.width * scale));
  canvas.height = Math.max(1, Math.round(bitmap.height * scale));
  const context = canvas.getContext("2d");
  if (!context) {
    bitmap.close();
    throw new Error("No pudimos preparar la foto. Inténtalo otra vez.");
  }

  try {
    context.fillStyle = "#fff";
    context.fillRect(0, 0, canvas.width, canvas.height);
    context.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
  } finally {
    bitmap.close();
  }

  const compressed = await new Promise<Blob>((resolve, reject) => {
    canvas.toBlob(
      (blob) => blob ? resolve(blob) : reject(new Error("No pudimos preparar la foto. Inténtalo otra vez.")),
      "image/jpeg",
      0.8,
    );
  });
  if (compressed.size > MAX_COMPRESSED_IMAGE_SIZE) {
    throw new Error("La foto quedó demasiado pesada. Elige una imagen más pequeña.");
  }
  return compressed;
}

type Rgb = [number, number, number];

function toLab([red, green, blue]: Rgb): Rgb {
  const [r, g, b] = [red, green, blue].map((value) => {
    const channel = value / 255;
    return channel > 0.04045 ? ((channel + 0.055) / 1.055) ** 2.4 : channel / 12.92;
  });
  const [x, y, z] = [
    (0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047,
    0.2126 * r + 0.7152 * g + 0.0722 * b,
    (0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883,
  ].map((value) => value > 0.008856 ? Math.cbrt(value) : 7.787 * value + 16 / 116);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
}

const distance = (first: Rgb, second: Rgb) => Math.hypot(first[0] - second[0], first[1] - second[1], first[2] - second[2]);

/**
 * Color del producto en la foto, sin contar el fondo. `reference` es el color que
 * escribió la persona (#rrggbb): decide cuál tomar cuando en la foto hay varios.
 */
export async function productColor(file: Blob, reference?: string): Promise<string> {
  const size = 80;
  const canvas = document.createElement("canvas");
  canvas.width = size;
  canvas.height = size;
  const context = canvas.getContext("2d", { willReadFrequently: true });
  if (!context) throw new Error("No se pudo leer el color de la foto.");
  const bitmap = await createImageBitmap(file);
  context.fillStyle = "#fff";
  context.fillRect(0, 0, size, size);
  context.drawImage(bitmap, 0, 0, size, size);
  bitmap.close();
  const { data } = context.getImageData(0, 0, size, size);
  const pixels = Array.from({ length: size * size }, (_, index): Rgb => [data[index * 4], data[index * 4 + 1], data[index * 4 + 2]]);
  const labs = pixels.map(toLab);

  // El fondo es lo que se alcanza desde los bordes sin cambios bruscos de color.
  const background = new Uint8Array(size * size);
  const pending: number[] = [];
  const corners = [0, size - 1, size * (size - 1), size * size - 1];
  for (const corner of corners) {
    background[corner] = 1;
    pending.push(corner);
    while (pending.length > 0) {
      const index = pending.pop()!;
      const column = index % size;
      for (const next of [column > 0 ? index - 1 : -1, column < size - 1 ? index + 1 : -1, index - size, index + size]) {
        if (next < 0 || next >= background.length || background[next]) continue;
        if (distance(labs[next], labs[index]) > 4 || distance(labs[next], labs[corner]) > 18) continue;
        background[next] = 1;
        pending.push(next);
      }
    }
  }
  const inside = pixels.map((_, index) => index).filter((index) => !background[index]);
  // Producto del mismo color que el fondo: se mira el centro de la foto.
  const chosen = inside.length >= size * size * 0.05
    ? inside
    : pixels.map((_, index) => index).filter((index) => Math.hypot(index % size - size / 2, Math.floor(index / size) - size / 2) < size / 4);

  const wanted = reference && /^#[0-9a-f]{6}$/i.test(reference)
    ? toLab([1, 3, 5].map((start) => parseInt(reference.slice(start, start + 2), 16)) as Rgb)
    : null;
  // La luz de la foto aclara u oscurece: en un color con tono importa más el tono.
  const lightness = wanted && Math.hypot(wanted[1], wanted[2]) > 8 ? 0.25 : 1;
  const tone = wanted ? Math.hypot(wanted[1], wanted[2]) : 0;
  const unlike = (color: Rgb, target: Rgb) => Math.hypot((color[0] - target[0]) * lightness, color[1] - target[1], color[2] - target[2]);
  // El producto suele estar en el centro.
  const weight = (index: number) => Math.exp(-(((index % size) - size / 2) ** 2 + (Math.floor(index / size) - size / 2) ** 2) / (2 * (size / 4.5) ** 2));
  // Gana el tono con más superficie alrededor suyo, no el de un solo punto.
  const near = (center: Rgb) => chosen.filter((index) => Math.hypot((labs[index][0] - center[0]) * 0.5, labs[index][1] - center[1], labs[index][2] - center[2]) < 9);
  let best = { score: -1, indexes: chosen };
  const step = Math.max(1, Math.floor(chosen.length / 250));
  for (let position = 0; position < chosen.length; position += step) {
    const center = labs[chosen[position]];
    const indexes = near(center);
    const score = indexes.reduce((total, index) => total + weight(index), 0) * (wanted ? Math.exp(-unlike(center, wanted) / 9) : 1)
      // Un gris o un blanco no es la prenda crema, aunque se parezca en claridad.
      * (tone > 8 && Math.hypot(center[1], center[2]) < tone * 0.4 ? 0.2 : 1);
    if (score > best.score) best = { score, indexes };
  }
  const total = best.indexes.reduce((sum, index) => sum + weight(index), 0);
  const color = [0, 1, 2].map((channel) => best.indexes.reduce((sum, index) => sum + pixels[index][channel] * weight(index), 0) / total);
  return `#${color.map((value) => Math.round(value).toString(16).padStart(2, "0")).join("")}`;
}
