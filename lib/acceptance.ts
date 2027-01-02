/** La fecha de la política de privacidad que se acepta al registrarse. Cámbiala cuando cambie el texto de la página. */
export const privacyVersion = "2027-01-01";

/** La prueba de que aceptó la política y confirmó su edad. La fecha la pone la tienda, y el cliente no la puede cambiar. */
export const acceptanceOf = (accepted: unknown) => accepted === true
  ? { privacy_version: privacyVersion, privacy_accepted_at: new Date().toISOString(), adult_confirmed: true }
  : null;
