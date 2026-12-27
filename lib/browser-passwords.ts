// El gestor de contraseñas del propio navegador (Edge, Chrome y Android). La página no guarda
// ninguna contraseña: se la entrega al navegador, que la cifra y la devuelve si la persona lo acepta.
// Safari y Firefox no tienen esta función: allí el navegador ofrece guardarla por su cuenta.
type PasswordCredentialLike = Credential & { password?: string };
type PasswordCredentialClass = new (data: { id: string; password: string; name?: string }) => Credential;

const credentialClass = () => (window as { PasswordCredential?: PasswordCredentialClass }).PasswordCredential;

export async function offerToSavePassword(id: string, password: string) {
  const PasswordCredential = credentialClass();
  if (!PasswordCredential || !id || !password) return;
  try {
    await navigator.credentials.store(new PasswordCredential({ id, password }));
  } catch (error) {
    console.warn("El navegador no guardó la contraseña.", error);
  }
}

/** La cuenta que la persona elige en el navegador, o null si no tiene ninguna guardada o no quiso. */
export async function askSavedPassword() {
  if (!credentialClass()) return null;
  try {
    const found = await navigator.credentials.get({ password: true, mediation: "optional" } as CredentialRequestOptions) as PasswordCredentialLike | null;
    return found?.type === "password" && found.password ? { id: found.id, password: found.password } : null;
  } catch (error) {
    console.warn("El navegador no entregó la contraseña.", error);
    return null;
  }
}
