// Cada dispositivo donde se marca se identifica con una llave que el navegador guarda y no deja copiar.
// Solo su parte pública sale de aquí: la guarda el administrador principal al autorizarlo.
const algorithm = { name: "ECDSA", namedCurve: "P-256" };

function openStore(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open("winkel-equipo", 1);
    request.onupgradeneeded = () => request.result.createObjectStore("llaves");
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

async function run<T>(mode: IDBTransactionMode, action: (store: IDBObjectStore) => IDBRequest<T>): Promise<T> {
  const database = await openStore();
  try {
    return await new Promise((resolve, reject) => {
      const transaction = database.transaction("llaves", mode);
      const request = action(transaction.objectStore("llaves"));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onerror = () => reject(transaction.error);
      transaction.onabort = () => reject(transaction.error);
    });
  } finally {
    database.close();
  }
}

const readKeys = () => run<CryptoKeyPair | undefined>("readonly", (store) => store.get("tienda"));

/** Cómo se reconoce este dispositivo, o vacío si nunca se ha autorizado. */
export async function deviceId() {
  const keys = await readKeys();
  return keys ? (await crypto.subtle.exportKey("jwk", keys.publicKey)).x ?? "" : "";
}

/** Prepara la llave de este dispositivo y devuelve su parte pública. */
export async function prepareDevice() {
  let keys = await readKeys();
  if (!keys) {
    keys = await crypto.subtle.generateKey(algorithm, false, ["sign", "verify"]);
    const made = keys;
    await run("readwrite", (store) => store.put(made, "tienda"));
  }
  // Para que el navegador no la borre cuando le falte espacio.
  await navigator.storage?.persist?.();
  const { kty, crv, x, y } = await crypto.subtle.exportKey("jwk", keys.publicKey);
  return { kty, crv, x, y };
}

export async function signWithDevice(text: string) {
  const keys = await readKeys();
  if (!keys) throw new Error("Este dispositivo no está autorizado.");
  const signature = await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, keys.privateKey, new TextEncoder().encode(text));
  return btoa(String.fromCharCode(...new Uint8Array(signature)));
}
