/** Dónde está guardada una foto de producto, a partir de su dirección pública. */
export const photoPath = (url: string) => decodeURIComponent(url.split("/product-images/")[1] ?? "");
